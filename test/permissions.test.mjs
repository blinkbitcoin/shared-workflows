import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import {
  REPOSITORY_DEFAULTS,
  SCOPES,
  USAGE,
  evaluate,
  grantOf,
  interpolate,
  jobPermissions,
  main,
  matrixLegs,
  parseWorkflow,
  repositoryOf,
  workflowReader,
} from '../scripts/integration/permissions.mjs';

const root = path.resolve(import.meta.dirname, '..');
const program = path.join(root, 'scripts/integration/permissions.mjs');
const roots = [];
after(() => roots.forEach((directory) => rmSync(directory, { recursive: true, force: true })));

function scratch() {
  const directory = mkdtempSync(path.join(tmpdir(), 'permissions-'));
  roots.push(directory);
  return directory;
}

/** A grant with every scope none, metadata read, and SET over it. */
function grant(set = {}) {
  return { ...Object.fromEntries(Object.keys(SCOPES).map((scope) => [scope, 'none'])), metadata: 'read', ...set };
}

/** The scopes above none a grant gives, metadata left out. */
function given(permissions) {
  return Object.fromEntries(Object.entries(permissions).filter(([scope, level]) => level !== 'none' && scope !== 'metadata'));
}

const CALLER = '/repository/.github/workflows/caller.yml';

/** jobPermissions over CALLER_TEXT, with each `./.github/workflows/X` in CALLED read from its text. */
function resolve(callerText, called = {}, repositoryDefault = 'read') {
  const readWorkflow = (uses) => {
    if (!(uses in called)) throw new Error(`no such file ${uses}`);
    return { path: `/repository/${uses.slice(2)}`, text: called[uses] };
  };
  return Object.fromEntries(jobPermissions({ caller: { path: CALLER, text: callerText }, readWorkflow, repositoryDefault }));
}

const step = '    runs-on: ubuntu-latest\n    steps: [{ run: "true" }]\n';

describe('grantOf', () => {
  test('read-all reads every scope that has a read, and none of the write-only ones', () => {
    const permissions = grantOf('read-all', 'here');
    assert.equal(permissions.contents, 'read');
    assert.equal(permissions['id-token'], 'none');
    assert.equal(permissions['copilot-requests'], 'none');
    assert.equal(permissions.metadata, 'read');
  });

  test('write-all gives every scope the most it takes', () => {
    const permissions = grantOf('write-all', 'here');
    assert.equal(permissions.contents, 'write');
    assert.equal(permissions['id-token'], 'write');
    assert.equal(permissions.models, 'read');
    assert.equal(permissions['vulnerability-alerts'], 'read');
  });

  test('{} is every scope at none but metadata', () => {
    assert.deepEqual(grantOf({}, 'here'), grant());
  });

  test('a map sets the scopes it names, none included, and every other to none', () => {
    assert.deepEqual(grantOf({ contents: 'write', issues: 'none', 'id-token': 'write' }, 'here'), grant({ contents: 'write', 'id-token': 'write' }));
  });

  test('an unknown scope, a level the scope does not take, or a block of another shape is an error naming WHERE', () => {
    assert.throws(() => grantOf({ metadata: 'read' }, 'x.yml'), /x\.yml: permissions names metadata, which is no GITHUB_TOKEN scope/);
    assert.throws(() => grantOf({ 'id-token': 'read' }, 'x.yml'), /x\.yml: permissions sets id-token to "read", not one of none, write/);
    assert.throws(() => grantOf(null, 'x.yml'), /x\.yml: permissions is null, not read-all/);
    assert.throws(() => grantOf(['contents'], 'x.yml'), /permissions is \["contents"\]/);
    assert.throws(() => grantOf('read', 'x.yml'), /permissions is "read"/);
  });
});

describe('REPOSITORY_DEFAULTS', () => {
  test('read reads contents and packages; write writes all but id-token and copilot-requests', () => {
    assert.deepEqual(REPOSITORY_DEFAULTS.read, grant({ contents: 'read', packages: 'read' }));
    assert.equal(REPOSITORY_DEFAULTS.write.contents, 'write');
    assert.equal(REPOSITORY_DEFAULTS.write['pull-requests'], 'write');
    assert.equal(REPOSITORY_DEFAULTS.write.models, 'read');
    assert.equal(REPOSITORY_DEFAULTS.write['id-token'], 'none');
    assert.equal(REPOSITORY_DEFAULTS.write['copilot-requests'], 'none');
  });
});

describe('evaluate', () => {
  const context = { inputs: { direction: 'Push', count: 3, flag: true, nothing: null, text: 'x' } };

  test('literals, with a quote doubled inside a string', () => {
    assert.equal(evaluate("'it''s'", {}), "it's");
    assert.equal(evaluate('1.5', {}), 1.5);
    assert.equal(evaluate('true', {}), true);
    assert.equal(evaluate('null ', {}), null);
  });

  test('fromJSON and format, and a job name that is longer only when the job is split', () => {
    assert.deepEqual(evaluate("fromJSON('[1,2]')", {}), [1, 2]);
    assert.equal(evaluate("format('{0} of {1}{2}', 1, inputs.count)", context), '1 of 3');
    assert.throws(() => evaluate("format('{0}'", {}), /lacks \)/);
    const name = "strategy.job-total != 1 && format('-{0}', strategy.job-index) || ''";
    assert.equal(evaluate(name, { strategy: { 'job-total': 1, 'job-index': 0 } }), '');
    assert.equal(evaluate(name, { strategy: { 'job-total': 2, 'job-index': 1 } }), '-1');
  });

  test('== and != compare strings ignoring case, and mixed types as numbers', () => {
    assert.equal(evaluate("inputs.direction == 'push'", context), true);
    assert.equal(evaluate("inputs.direction != 'pull'", context), true);
    assert.equal(evaluate("inputs.count == '3'", context), true);
    assert.equal(evaluate('inputs.flag == 1', context), true);
    assert.equal(evaluate('inputs.nothing == 0', context), true);
    assert.equal(evaluate('false == 0', context), true);
    assert.equal(evaluate('inputs.count == 4', context), false);
  });

  test('&&, || and ! give GitHub truthiness, the operands themselves', () => {
    assert.equal(evaluate("inputs.direction == 'pull' && 'Pull' || 'Push'", context), 'Push');
    assert.equal(evaluate("inputs.flag && 'yes'", context), 'yes');
    assert.equal(evaluate("'' || 'fallback'", context), 'fallback');
    assert.equal(evaluate("'a' || 'b'", context), 'a');
    assert.equal(evaluate('!(inputs.count == 3)', context), false);
    assert.equal(evaluate("!'NaN'", {}), false);
    assert.equal(evaluate('!(inputs.text == 1)', context), true);
  });

  test('a property a context lacks, or one read through a value that is no map, is null', () => {
    assert.equal(evaluate('inputs.missing', context), null);
    assert.equal(evaluate('inputs.text.length', context), null);
    assert.equal(evaluate('inputs.nothing.x', context), null);
    assert.equal(evaluate('inputs.constructor', context), null);
  });

  test('what it cannot read is an error, never a guess', () => {
    assert.throws(() => evaluate('a < b', context), /cannot read "a < b" past " < b"/);
    assert.throws(() => evaluate('!', context), /ends too soon/);
    assert.throws(() => evaluate("('a'", context), /lacks \)/);
    assert.throws(() => evaluate("'a' 'b'", context), /has more after its end/);
    assert.throws(() => evaluate('inputs.', context), /has a \. with no name after it/);
    assert.throws(() => evaluate('inputs.(', context), /has a \. with no name after it/);
    assert.throws(() => evaluate('github.ref', context), /reads github, which the resolver cannot evaluate/);
    assert.throws(() => evaluate(')', context), /reads \), which the resolver cannot evaluate/);
    assert.throws(() => evaluate('matrix.os', context), /reads matrix/);
  });
});

describe('interpolate', () => {
  test('a value that is one expression keeps its type; text gets each expression as text', () => {
    assert.equal(interpolate(true, {}), true);
    assert.equal(interpolate('${{ true }}', {}), true);
    assert.equal(interpolate('Tests / ${{ null }}${{ 2 }}', {}), 'Tests / 2');
    assert.equal(interpolate("${{ 'a' }}${{ 'b' }}", {}), 'ab');
    assert.equal(interpolate('plain', {}), 'plain');
  });
});

describe('matrixLegs', () => {
  test('one null leg without a matrix', () => {
    assert.deepEqual(matrixLegs(undefined, 'here'), [null]);
    assert.deepEqual(matrixLegs({ 'fail-fast': false }, 'here'), [null]);
  });

  test('every combination of the lists, exclude dropped, include merged or added', () => {
    const legs = matrixLegs(
      {
        matrix: {
          os: ['linux', 'mac'],
          node: [22, 24],
          exclude: [{ os: 'mac', node: 22 }],
          include: [{ os: 'linux', extra: 'x' }, { os: 'windows', node: 24 }],
        },
      },
      'here',
    );
    assert.deepEqual(legs, [
      { os: 'linux', node: 22, extra: 'x' },
      { os: 'linux', node: 24, extra: 'x' },
      { os: 'mac', node: 24 },
      { os: 'windows', node: 24 },
    ]);
    assert.deepEqual(matrixLegs({ matrix: { include: [{ a: 1 }, { a: 2 }] } }, 'here'), [{ a: 1 }, { a: 2 }]);
  });

  test('a list from an expression over the inputs is what it gives', () => {
    const strategy = { matrix: { shard: '${{ fromJSON(inputs.shards) }}' } };
    assert.deepEqual(matrixLegs(strategy, 'w', { shards: '["1/2","2/2"]' }), [{ shard: '1/2' }, { shard: '2/2' }]);
    assert.throws(() => matrixLegs(strategy, 'w', { shards: 'no list' }), /its matrix shard is not a list/);
  });

  test('a list only the run knows is one leg, whether read from a job before it or passed on as an input', () => {
    const leg = '<known only in the run>';
    const strategy = { matrix: { phone: ['a', 'b'], shard: '${{ fromJSON(needs.plan.outputs.shards) }}' } };
    assert.deepEqual(matrixLegs(strategy, 'w', {}), [{ phone: 'a', shard: leg }, { phone: 'b', shard: leg }]);
    const called = { on: { workflow_call: { inputs: { shards: { type: 'string' } } } }, jobs: { b: { name: 'B', permissions: { contents: 'write' }, strategy: { matrix: { shard: '${{ fromJSON(inputs.shards) }}' } } } } };
    const caller = { path: 'c.yml', text: JSON.stringify({ name: 'C', on: 'push', jobs: { a: { uses: './called.yml', permissions: { contents: 'read' }, with: { shards: '${{ needs.plan.outputs.shards }}' } } } }) };
    const readWorkflow = () => ({ path: 'called.yml', text: JSON.stringify(called) });
    assert.throws(() => jobPermissions({ caller, readWorkflow, repositoryDefault: 'read' }), /asks for contents: write/);
  });

  test('a matrix, list, include or exclude from an expression that cannot be evaluated is an error naming WHERE', () => {
    for (const matrix of [null, '${{ fromJSON(inputs.m) }}', ['a']]) {
      assert.throws(() => matrixLegs({ matrix }, 'x.yml: job j'), /x\.yml: job j: its matrix itself is not a list/);
    }
    assert.throws(() => matrixLegs({ matrix: { os: '${{ x }}' } }, 'w'), /its matrix os is not a list/);
    assert.throws(() => matrixLegs({ matrix: { os: ['a'], include: '${{ x }}' } }, 'w'), /its matrix include is not a list/);
    assert.throws(() => matrixLegs({ matrix: { os: ['a'], exclude: '${{ x }}' } }, 'w'), /its matrix exclude is not a list/);
  });
});

describe('parseWorkflow', () => {
  test('a map of a workflow', () => {
    assert.deepEqual(parseWorkflow({ path: 'w.yml', text: 'on: push\njobs: {}\n' }), { on: 'push', jobs: {} });
  });

  test('text that is no YAML, or no map, is an error naming the file', () => {
    assert.throws(() => parseWorkflow({ path: 'w.yml', text: 'a: [\n' }), /w\.yml is not YAML yq can read: .+/);
    for (const text of ['', 'hello\n', '- a\n']) {
      assert.throws(() => parseWorkflow({ path: 'w.yml', text }), /w\.yml is not a workflow: its top level is not a map/);
    }
  });

  test('without yq it says why', () => {
    const saved = process.env.PATH;
    process.env.PATH = scratch();
    try {
      assert.throws(() => parseWorkflow({ path: 'w.yml', text: 'on: push\n' }), /w\.yml is not YAML yq can read: .*ENOENT/);
    } finally {
      process.env.PATH = saved;
    }
  });
});

describe('jobPermissions', () => {
  test('with no block anywhere every job gets the repository default, under the file name act gives it', () => {
    const caller = `on: push\njobs:\n  build:\n${step}`;
    assert.deepEqual(resolve(caller), { 'caller.yml/build': REPOSITORY_DEFAULTS.read });
    assert.deepEqual(resolve(caller, {}, 'write'), { 'caller.yml/build': REPOSITORY_DEFAULTS.write });
    assert.deepEqual(resolve('on: push\n'), {});
  });

  test('a repository default other than read or write is an error', () => {
    assert.throws(() => resolve('on: push\n', {}, 'all'), /the repository default is "all", not read or write/);
  });

  test("the top-level block applies to a job without its own, and a job's block replaces it, not merges", () => {
    const caller = [
      'name: Pipeline',
      'on: push',
      'permissions:',
      '  contents: write',
      '  issues: write',
      'jobs:',
      '  plain:',
      step,
      '  own:',
      '    name: Own block',
      '    permissions:',
      '      pull-requests: write',
      step,
    ].join('\n');
    const jobs = resolve(caller);
    assert.deepEqual(given(jobs['Pipeline/plain']), { contents: 'write', issues: 'write' });
    assert.deepEqual(given(jobs['Pipeline/Own block']), { 'pull-requests': 'write' });
  });

  test('v0.6.2: a block in a called workflow replaces the calling job grant, so build-prepare has no block', () => {
    const caller = [
      'on: push',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  prepare:',
      '    permissions:',
      '      contents: write',
      '      actions: write',
      '    uses: ./.github/workflows/build-prepare.yml',
    ].join('\n');
    const job = `jobs:\n  prepare:\n    name: Prepare\n${step}`;
    const withBlock = resolve(caller, { './.github/workflows/build-prepare.yml': `name: Build prepare\non: workflow_call\npermissions:\n  contents: read\n${job}` });
    assert.deepEqual(given(withBlock['prepare/Build prepare/Prepare']), { contents: 'read' });
    const without = resolve(caller, { './.github/workflows/build-prepare.yml': `name: Build prepare\non: workflow_call\n${job}` });
    assert.deepEqual(given(without['prepare/Build prepare/Prepare']), { contents: 'write', actions: 'write' });
  });

  test("a calling job without a block passes on what it gets: its workflow's block, else the repository default", () => {
    const called = { './.github/workflows/x.yml': `on: workflow_call\njobs:\n  work:\n${step}` };
    const withTop = resolve(`on: push\npermissions:\n  statuses: write\njobs:\n  call:\n    uses: ./.github/workflows/x.yml\n`, called);
    assert.deepEqual(given(withTop['call/x.yml/work']), { statuses: 'write' });
    const bare = resolve(`on: push\njobs:\n  call:\n    uses: ./.github/workflows/x.yml\n`, called, 'write');
    assert.deepEqual(bare['call/x.yml/work'], REPOSITORY_DEFAULTS.write);
  });

  test('a called workflow asking above its calling job is an error naming the job and the scope', () => {
    const caller = `on: push\njobs:\n  call:\n    permissions:\n      contents: read\n    uses: ./.github/workflows/x.yml\n`;
    const called = { './.github/workflows/x.yml': `on: workflow_call\njobs:\n  work:\n    permissions:\n      contents: write\n${step}` };
    assert.throws(
      () => resolve(caller, called),
      /\/repository\/\.github\/workflows\/x\.yml: job work asks for contents: write, above the contents: read its calling job call grants; GitHub refuses to start the run/,
    );
  });

  test('nested calls hold the ceiling at every level, and only the nearest calling job prefixes a name', () => {
    const caller = `on: push\npermissions: write-all\njobs:\n  outer:\n    uses: ./.github/workflows/middle.yml\n`;
    const middle = (inner) =>
      `name: Middle\non: workflow_call\njobs:\n  inner:\n    name: Inner call\n    permissions:\n      contents: read\n    uses: ./.github/workflows/${inner}.yml\n  direct:\n${step}`;
    const jobs = resolve(caller, {
      './.github/workflows/middle.yml': middle('inner'),
      './.github/workflows/inner.yml': `name: Inner\non: workflow_call\njobs:\n  leaf:\n    name: Leaf\n${step}`,
    });
    assert.deepEqual(given(jobs['Inner call/Inner/Leaf']), { contents: 'read' });
    assert.deepEqual(jobs['outer/Middle/direct'], grantOf('write-all', 'here'));
    assert.throws(
      () =>
        resolve(caller, {
          './.github/workflows/middle.yml': middle('greedy'),
          './.github/workflows/greedy.yml': `on: workflow_call\npermissions:\n  contents: write\njobs:\n  leaf:\n${step}`,
        }),
      /greedy\.yml: job leaf asks for contents: write, above the contents: read its calling job Inner call grants/,
    );
  });

  test('a name from inputs evaluates as act does: the with: values over the defaults, through every level', () => {
    const caller = `on: push\njobs:\n  listing:\n    uses: ./.github/workflows/listing.yml\n    with:\n      direction: push\n      unused: \${{ needs.x.outputs.y }}\n`;
    const listing = [
      'name: Listing',
      'on:',
      '  workflow_call:',
      '    inputs:',
      '      direction: { type: string, default: pull }',
      '      bare:',
      '      plain: { type: string }',
      'jobs:',
      '  ios:',
      "    name: ${{ inputs.direction == 'pull' && 'Pull iOS' || 'Push iOS' }}",
      '    uses: ./.github/workflows/store.yml',
      '    with:',
      '      platform: ${{ inputs.direction }}',
    ].join('\n');
    const store = `name: Store\non:\n  workflow_call:\njobs:\n  store:\n    name: Store \${{ inputs.platform }}\${{ inputs.bare }}\n${step}`;
    const jobs = resolve(caller, { './.github/workflows/listing.yml': listing, './.github/workflows/store.yml': store });
    assert.deepEqual(Object.keys(jobs), ['Push iOS/Store/Store push']);
  });

  test('a name reading a value the resolver could not evaluate, or a context it does not hold, is an error naming the job', () => {
    const caller = `on: push\njobs:\n  call:\n    uses: ./.github/workflows/x.yml\n    with:\n      ref: \${{ needs.a.outputs.b }}\n`;
    const called = { './.github/workflows/x.yml': `on: workflow_call\njobs:\n  work:\n    name: \${{ inputs.ref }}\n${step}` };
    assert.throws(() => resolve(caller, called), /x\.yml: job work: its name "\s*inputs\.ref\s*" reads inputs\.ref, whose value the resolver could not evaluate/);
    assert.throws(() => resolve(`on: push\njobs:\n  a:\n    name: \${{ github.ref }}\n${step}`), /caller\.yml: job a: its name .* reads github/);
  });

  test('a matrix job is one name per leg, with -N after each when there are more than one', () => {
    const caller = [
      'on: push',
      'jobs:',
      '  tests:',
      '    name: Tests / ${{ matrix.title }}',
      '    strategy:',
      '      matrix:',
      '        title: [one, two]',
      step,
      '  single:',
      '    strategy: { matrix: { os: [linux] } }',
      step,
      '  call:',
      '    strategy: { matrix: { leg: [a, b] } }',
      '    uses: ./.github/workflows/x.yml',
    ].join('\n');
    const jobs = resolve(caller, { './.github/workflows/x.yml': `name: X\non: workflow_call\njobs:\n  work:\n${step}` });
    assert.deepEqual(Object.keys(jobs), ['caller.yml/Tests / one-1', 'caller.yml/Tests / two-2', 'caller.yml/single', 'call-1/X/work', 'call-2/X/work']);
  });

  test('two jobs act would name alike share a key when their permissions agree, and are an error when not', () => {
    const twin = (second) => `on: push\njobs:\n  a:\n    name: Same\n${step}  b:\n    name: Same\n${second}${step}`;
    assert.deepEqual(Object.keys(resolve(twin(''))), ['caller.yml/Same']);
    assert.throws(
      () => resolve(twin('    permissions: write-all\n')),
      /caller\.yml: job b: act names two jobs caller\.yml\/Same with different permissions/,
    );
  });

  test('a call it cannot read, or one already in its chain of calls, is an error naming the job', () => {
    assert.throws(
      () => resolve(`on: push\njobs:\n  call:\n    uses: ./.github/workflows/gone.yml\n`),
      /caller\.yml: job call calls \.\/\.github\/workflows\/gone\.yml, which cannot be read: no such file/,
    );
    const loop = `on: workflow_call\njobs:\n  again:\n    uses: ./.github/workflows/loop.yml\n`;
    assert.throws(
      () => resolve(`on: push\njobs:\n  call:\n    uses: ./.github/workflows/loop.yml\n`, { './.github/workflows/loop.yml': loop }),
      /loop\.yml: job again calls \.\/\.github\/workflows\/loop\.yml, which is already in its chain of calls/,
    );
  });
});

describe('workflowReader', () => {
  const repository = scratch();
  const other = scratch();
  mkdirSync(path.join(repository, '.github/workflows'), { recursive: true });
  mkdirSync(path.join(other, '.github/workflows'), { recursive: true });
  writeFileSync(path.join(repository, '.github/workflows/local.yml'), 'local');
  writeFileSync(path.join(other, '.github/workflows/remote.yml'), 'remote');
  const read = workflowReader(new Map([['owner/other', other]]));
  const from = path.join(repository, '.github/workflows/caller.yml');

  test('./ resolves against the calling file own repository, OWNER/NAME@REF against its --repository whatever the ref', () => {
    assert.deepEqual(read('./.github/workflows/local.yml', from), { path: path.join(repository, '.github/workflows/local.yml'), text: 'local' });
    assert.equal(read('owner/other/.github/workflows/remote.yml@v0', from).text, 'remote');
  });

  test('a call of another form, an unnamed repository or a missing file is an error', () => {
    assert.throws(() => read('owner/other/remote.yml', from), /neither \.\/\.github\/workflows\/FILE nor OWNER\/NAME/);
    assert.throws(() => read('owner/none/.github/workflows/x.yml@v0', from), /no --repository names owner\/none/);
    assert.throws(() => read('./.github/workflows/missing.yml', from), /ENOENT/);
  });

  test('repositoryOf: the directory above .github/workflows, and an error for a file elsewhere', () => {
    assert.equal(repositoryOf('/a/b/.github/workflows/c.yml'), '/a/b');
    assert.throws(() => repositoryOf('/a/workflows/c.yml'), /\/a\/workflows\/c\.yml is not under a \.github\/workflows directory/);
    assert.throws(() => repositoryOf('/a/b/c.yml'), /is not under a \.github\/workflows directory/);
  });
});

describe('main', () => {
  function io() {
    const out = { stdout: '', stderr: '' };
    return { out, streams: { stdout: { write: (text) => (out.stdout += text) }, stderr: { write: (text) => (out.stderr += text) } } };
  }

  function callerFile(text) {
    const directory = path.join(scratch(), '.github/workflows');
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, 'caller.yml'), text);
    return path.join(directory, 'caller.yml');
  }

  test('prints every job with every scope as JSON and exits 0', () => {
    const { out, streams } = io();
    const file = callerFile(`on: push\njobs:\n  build:\n${step}`);
    assert.equal(main(['--caller', file, '--default', 'write'], streams), 0, out.stderr);
    assert.deepEqual(JSON.parse(out.stdout), { jobs: { 'caller.yml/build': REPOSITORY_DEFAULTS.write } });
  });

  test('a ceiling broken, or a caller it cannot read, is exit 1 with ::error::', () => {
    const file = callerFile(`on: push\npermissions: {}\njobs:\n  call:\n    uses: ./.github/workflows/x.yml\n`);
    writeFileSync(path.join(path.dirname(file), 'x.yml'), `on: workflow_call\npermissions: read-all\njobs:\n  work:\n${step}`);
    const ceiling = io();
    assert.equal(main(['--caller', file, '--repository', 'owner/name=/nowhere'], ceiling.streams), 1);
    assert.match(ceiling.out.stderr, /^::error::.*x\.yml: job work asks for actions: read, above the actions: none its calling job call grants/);
    const missing = io();
    assert.equal(main(['--caller', '/nowhere/caller.yml'], missing.streams), 1);
    assert.match(missing.out.stderr, /^::error::ENOENT.*\/nowhere\/caller\.yml/);
  });

  test('bad arguments are exit 2 with the usage', () => {
    for (const argv of [['--nope'], ['--caller', 'c', '--repository', 'noslash=/x'], ['--default', 'read'], ['--caller', 'c', '--default', 'all']]) {
      const { out, streams } = io();
      assert.equal(main(argv, streams), 2, argv.join(' '));
      assert.ok(out.stderr.endsWith(`${USAGE}\n`), out.stderr);
    }
  });
});

describe('the real scenario callers against these workflows', () => {
  // As run.sh lays a cell out: the caller copied into a clone of this
  // repository's .github/workflows, under a file name of its own.
  function run(scenario) {
    const clone = scratch();
    const workflows = path.join(clone, '.github/workflows');
    cpSync(path.join(root, '.github/workflows'), workflows, { recursive: true });
    const caller = path.join(workflows, `${scenario}-run-1.yml`);
    cpSync(path.join(root, 'test/integration/scenarios', scenario, 'caller.yml'), caller);
    const result = spawnSync(process.execPath, [program, '--caller', caller, '--repository', `blinkbitcoin/shared-workflows=${clone}`], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).jobs;
  }

  test('publish-github-release: its release job writes contents, under the name act logged', () => {
    const jobs = run('publish-github-release');
    assert.deepEqual(given(jobs['release/Publish GitHub release/Publish']), { contents: 'write' });
    assert.ok('publish-github-release-run-1.yml/seed' in jobs);
  });

  test('pr-release: the release job writes contents, pull requests and actions', () => {
    const jobs = run('pr-release');
    assert.deepEqual(given(jobs['release/PR release/Release']), { contents: 'write', 'pull-requests': 'write', actions: 'write' });
  });

  test('check: every gate act logged only reads contents', () => {
    const jobs = run('check');
    for (const name of ['CI', 'Changes', 'Code', 'Contract', 'Dependencies', 'Docs', 'Secrets']) {
      assert.deepEqual(given(jobs[`caller/Checks/${name}`]), { contents: 'read' }, name);
    }
  });

  test('publish-store-listing and publish-beta: names from inputs, and a nested call under its nearest calling job', () => {
    assert.deepEqual(Object.keys(run('publish-store-listing')).sort(), ['Push Android listing/Publish store/Store', 'Push iOS listing/Publish store/Store']);
    assert.deepEqual(given(run('publish-beta')['Prepare/Build prepare/Prepare']), { contents: 'read', actions: 'write' });
  });
});
