import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { jobPermissions, SCOPES, workflowReader } from '../scripts/integration/permissions.mjs';
import {
  COMMENT,
  FIX,
  INHERITED,
  OUTPUT,
  ROOT,
  WORKFLOWS,
  callable,
  differences,
  main,
  readWorkflows,
  render,
  serialize,
} from '../scripts/self/render-caller-permissions.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(REPO, 'scripts/self/render-caller-permissions.mjs');
const scratch = mkdtempSync(path.join(tmpdir(), 'render-caller-permissions-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const call = { workflow_call: { inputs: { flag: { type: 'boolean', default: false }, name: { type: 'string' } } } };
const PLAIN = { name: 'plain.yml', workflow: { on: call, permissions: { contents: 'read' }, jobs: { a: {}, b: { permissions: { contents: 'write', 'id-token': 'write' } } } } };
const INHERITS = { name: 'inherits.yml', workflow: { on: call, jobs: { only: { 'runs-on': 'ubuntu-latest' } } } };
const HAND = {
  'inherits.yml': {
    always: { contents: 'read' },
    when: [
      { input: 'flag', is: 'true', grants: { contents: 'write' }, why: 'the flag step' },
      { input: 'name', is: 'set', grants: { actions: 'read' }, why: 'the name step' },
    ],
  },
};
const message = (fn) => {
  try {
    fn();
  } catch (error) {
    return error.message;
  }
  assert.fail('expected it to throw');
};

// --- render ---------------------------------------------------------------

test('a workflow with blocks takes each scope at the most any job asks for, the top-level block counting for a job without its own', () => {
  assert.deepEqual(render([PLAIN], {}), {
    $comment: COMMENT,
    workflows: { 'plain.yml': { always: { contents: 'write', 'id-token': 'write' }, when: [] } },
  });
});

test('a uses: job with a block counts, a scope at none is left out, and the workflows come out sorted', () => {
  const nested = { name: 'a-caller.yml', workflow: { on: 'workflow_call', jobs: { inner: { uses: './x.yml', permissions: { actions: 'none', pages: 'write' } } } } };
  const table = render([PLAIN, nested], {});
  assert.deepEqual(Object.keys(table.workflows), ['a-caller.yml', 'plain.yml']);
  assert.deepEqual(table.workflows['a-caller.yml'].always, { pages: 'write' });
});

test('only callable workflows are listed, in every spelling of on:', () => {
  assert.equal(callable({ on: 'workflow_call' }), true);
  assert.equal(callable({ on: 'push' }), false);
  assert.equal(callable({ on: ['push', 'workflow_call'] }), true);
  assert.equal(callable({ on: ['push'] }), false);
  assert.equal(callable({ on: { workflow_call: null } }), true);
  assert.equal(callable({ on: { push: {} } }), false);
  assert.equal(callable({ on: null }), false);
  assert.equal(callable({}), false);
  assert.deepEqual(render([{ name: 'ci.yml', workflow: { on: 'push', jobs: { a: {} } } }], {}).workflows, {});
});

test('a callable workflow with no jobs, or jobs that are not a map, needs nothing; a job that is not a map takes the top-level block', () => {
  const table = render(
    [
      { name: 'empty.yml', workflow: { on: call, permissions: { contents: 'read' } } },
      { name: 'odd.yml', workflow: { on: call, permissions: { contents: 'read' }, jobs: ['x'] } },
      { name: 'null-job.yml', workflow: { on: call, permissions: { contents: 'read' }, jobs: { a: null } } },
    ],
    {},
  );
  assert.deepEqual(table.workflows, {
    'empty.yml': { always: {}, when: [] },
    'null-job.yml': { always: { contents: 'read' }, when: [] },
    'odd.yml': { always: {}, when: [] },
  });
});

test('an inheriting job takes its always and its when entries from the hand-written list, each with its input default', () => {
  assert.deepEqual(render([INHERITS], HAND).workflows['inherits.yml'], {
    always: { contents: 'read' },
    when: [
      { input: 'flag', is: 'true', default: false, grants: { contents: 'write' }, why: 'the flag step' },
      { input: 'name', is: 'set', default: null, grants: { actions: 'read' }, why: 'the name step' },
    ],
  });
});

test('an inheriting job its workflow does not list fails, naming the workflow and every such job', () => {
  const two = { name: 'two.yml', workflow: { on: call, jobs: { one: {}, two: {}, own: { permissions: {} } } } };
  const lines = message(() => render([two, PLAIN], {})).split('\n');
  assert.deepEqual(lines, [
    `${WORKFLOWS}/two.yml: job one has no permissions block and neither has the workflow, so it inherits its caller's token; say what it needs in INHERITED in scripts/self/render-caller-permissions.mjs`,
    `${WORKFLOWS}/two.yml: job two has no permissions block and neither has the workflow, so it inherits its caller's token; say what it needs in INHERITED in scripts/self/render-caller-permissions.mjs`,
  ]);
});

test('a listed workflow that is missing, not callable, or no longer inherits fails', () => {
  const lines = message(() =>
    render([PLAIN, { name: 'ci.yml', workflow: { on: 'push', jobs: {} } }], { 'gone.yml': HAND['inherits.yml'], 'ci.yml': HAND['inherits.yml'], 'plain.yml': HAND['inherits.yml'] }),
  ).split('\n');
  assert.deepEqual(lines, [
    `INHERITED names gone.yml, which is no callable workflow under ${WORKFLOWS}`,
    `INHERITED names ci.yml, which is no callable workflow under ${WORKFLOWS}`,
    "INHERITED lists plain.yml, but every job of it has a permissions block (its own or the workflow's); remove the entry",
  ]);
});

test('a when entry naming an input the workflow does not declare, a bad is, or an is that does not fit the input type fails', () => {
  const entry = (when) => ({ 'inherits.yml': { always: {}, when } });
  const grants = { actions: 'read' };
  const lines = message(() =>
    render(
      [INHERITS],
      entry([
        { input: 'missing', is: 'set', grants, why: '' },
        { input: 'flag', is: 'on', grants, why: '' },
        { input: 'flag', is: 'set', grants, why: '' },
        { input: 'name', is: 'true', grants, why: '' },
      ]),
    ),
  ).split('\n');
  assert.deepEqual(lines, [
    `INHERITED inherits.yml when missing: ${WORKFLOWS}/inherits.yml declares no input missing`,
    'INHERITED inherits.yml when flag: is is "on", not "true" (a boolean input) or "set" (a string input)',
    'INHERITED inherits.yml when flag: is "set" is for a string input, and flag is of type boolean',
    'INHERITED inherits.yml when name: is "true" is for a boolean input, and name is of type string',
  ]);
});

test('an input declared with no body has no type, and a workflow without inputs declares none', () => {
  const bare = { name: 'inherits.yml', workflow: { on: { workflow_call: { inputs: { flag: null } } }, jobs: { only: {} } } };
  assert.match(message(() => render([bare], HAND)), /is "true" is for a boolean input, and flag is of type undefined/);
  const none = { name: 'inherits.yml', workflow: { on: 'workflow_call', jobs: { only: {} } } };
  assert.match(message(() => render([none], HAND)), /declares no input flag/);
  const noInputs = { name: 'inherits.yml', workflow: { on: { workflow_call: null }, jobs: { only: {} } } };
  assert.match(message(() => render([noInputs], HAND)), /declares no input flag/);
  const listInputs = { name: 'inherits.yml', workflow: { on: { workflow_call: { inputs: [] } }, jobs: { only: {} } } };
  assert.match(message(() => render([listInputs], HAND)), /declares no input flag/);
});

test('a scope or level that is no GITHUB_TOKEN permission fails through the shared rules', () => {
  assert.match(message(() => render([{ name: 'x.yml', workflow: { on: call, jobs: { a: { permissions: { metadata: 'read' } } } } }], {})), /job a: permissions names metadata/);
  assert.match(message(() => render([INHERITS], { 'inherits.yml': { always: { contents: 'admin' }, when: [] } })), /INHERITED inherits.yml always: permissions sets contents to "admin"/);
});

// --- differences ----------------------------------------------------------

const TABLE = render([PLAIN], {});

test('differences: none for the file as written, and each workflow that differs, is missing or is extra named', () => {
  assert.deepEqual(differences(serialize(TABLE), TABLE), []);
  assert.deepEqual(differences(null, TABLE), [`${OUTPUT} does not exist`]);
  assert.deepEqual(differences('{', TABLE), [`${OUTPUT} is not JSON`]);
  for (const text of ['null', '5', '[]', '{}', '{"workflows":[]}']) assert.deepEqual(differences(text, TABLE), ['plain.yml is missing'], text);
  const extra = { workflows: { ...TABLE.workflows, 'old.yml': { always: {}, when: [] } } };
  assert.deepEqual(differences(JSON.stringify(extra), TABLE), ['old.yml is listed, and is no callable workflow']);
  const changed = { workflows: { 'plain.yml': { always: { contents: 'read' }, when: [] } } };
  assert.deepEqual(differences(JSON.stringify(changed), TABLE), [
    'plain.yml holds {"always":{"contents":"read"},"when":[]}, and its workflow generates {"always":{"contents":"write","id-token":"write"},"when":[]}',
  ]);
  assert.deepEqual(differences(JSON.stringify(TABLE), TABLE), ['its $comment or layout differs']);
});

// --- the program, over a tree of its own -----------------------------------

let trees = 0;
/** A fresh tree with WORKFLOWS (name -> YAML text) and, when given, the output file. */
function tree(workflows, output) {
  const root = path.join(scratch, `tree-${(trees += 1)}`);
  mkdirSync(path.join(root, WORKFLOWS), { recursive: true });
  mkdirSync(path.join(root, 'packages/app-tooling'), { recursive: true });
  for (const [name, text] of Object.entries(workflows)) writeFileSync(path.join(root, WORKFLOWS, name), text);
  if (output !== undefined) writeFileSync(path.join(root, OUTPUT), output);
  return root;
}

const PLAIN_YAML = 'on:\n  workflow_call:\npermissions:\n  contents: read\njobs:\n  a:\n    runs-on: x\n';
const EXPECTED = serialize({ $comment: COMMENT, workflows: { 'plain.yaml': { always: { contents: 'read' }, when: [] } } });

/** The program over ROOT; a fixture tree has no build-prepare.yml, so INHERITED is empty unless it is this repository. */
function run(argv, root) {
  const out = [];
  const err = [];
  const inherited = root === REPO ? undefined : {};
  const code = main(argv, { root, inherited, out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out, err };
}

test('the workflows are read from .github/workflows, .yml and .yaml alike, anything else ignored', () => {
  const root = tree({ 'plain.yaml': PLAIN_YAML, 'README.md': '# not a workflow\n' });
  assert.deepEqual(
    readWorkflows(root).map(({ name }) => name),
    ['plain.yaml'],
  );
});

test('--write writes the file, then says it is up to date; --check, or no argument, then passes silently', () => {
  const root = tree({ 'plain.yaml': PLAIN_YAML });
  assert.deepEqual(run(['--write'], root), { code: 0, out: [`rewrote ${OUTPUT}`], err: [] });
  assert.equal(readFileSync(path.join(root, OUTPUT), 'utf8'), EXPECTED);
  assert.deepEqual(run(['--write'], root), { code: 0, out: [`${OUTPUT} already up to date`], err: [] });
  assert.deepEqual(run(['--check'], root), { code: 0, out: [], err: [] });
  assert.deepEqual(run([], root), { code: 0, out: [], err: [] });
});

test('--check fails on a stale file, naming each difference and the command that fixes it', () => {
  const root = tree({ 'plain.yaml': PLAIN_YAML.replace('contents: read', 'contents: write') }, EXPECTED);
  assert.deepEqual(run(['--check'], root), {
    code: 1,
    out: [],
    err: [
      `::error::${OUTPUT} is not what ${WORKFLOWS} generate: plain.yaml holds {"always":{"contents":"read"},"when":[]}, and its workflow generates {"always":{"contents":"write"},"when":[]}`,
      `::error::never edit ${OUTPUT} by hand; run: ${FIX}`,
    ],
  });
  assert.equal(run(['--check'], tree({ 'plain.yaml': PLAIN_YAML })).code, 1);
});

test('a workflow it cannot render stops it with every problem, before anything is written', () => {
  const root = tree({ 'a.yml': 'on: workflow_call\njobs:\n  one: {}\n  two: {}\n' });
  const result = run(['--write'], root);
  assert.equal(result.code, 1);
  assert.equal(result.err.length, 2);
  assert.match(result.err[0], /^::error::\.github\/workflows\/a\.yml: job one has no permissions block/);
  assert.match(result.err[1], /job two has no permissions block/);
  assert.throws(() => readFileSync(path.join(root, OUTPUT)), /ENOENT/);
  assert.match(run([], tree({ 'bad.yml': 'on: [\n' })).err[0], /^::error::\.github\/workflows\/bad\.yml is not YAML yq can read/);
});

test('an unknown argument, or more than one, is a usage error', () => {
  const usage = (args) => `::error::unknown arguments: ${args} (usage: render-caller-permissions.mjs [--check|--write])`;
  assert.deepEqual(run(['--fix'], REPO), { code: 2, out: [], err: [usage('--fix')] });
  assert.deepEqual(run(['--check', '--write'], REPO), { code: 2, out: [], err: [usage('--check --write')] });
});

test('without io it writes to the real stdout and stderr', (t) => {
  const root = tree({ 'plain.yaml': PLAIN_YAML });
  const stderr = t.mock.method(process.stderr, 'write', () => true);
  assert.equal(main([], { root, inherited: {} }), 1);
  assert.equal(stderr.mock.calls[0].arguments[0], `::error::${OUTPUT} is not what ${WORKFLOWS} generate: ${OUTPUT} does not exist\n`);
  stderr.mock.restore();
  const stdout = t.mock.method(process.stdout, 'write', () => true);
  assert.equal(main(['--write'], { root, inherited: {} }), 0);
  stdout.mock.restore();
  assert.equal(stdout.mock.calls[0].arguments[0], `rewrote ${OUTPUT}\n`);
});

// --- the real workflows ----------------------------------------------------

const committed = JSON.parse(readFileSync(path.join(REPO, OUTPUT), 'utf8'));

test('the committed table is what the workflows generate, so a permissions change without regenerating fails here', () => {
  assert.equal(ROOT, REPO);
  assert.deepEqual(run(['--check'], REPO), { code: 0, out: [], err: [] });
});

test('every inheriting workflow is listed by hand, and build-prepare is the one today', () => {
  assert.deepEqual(Object.keys(INHERITED), ['build-prepare.yml']);
  assert.deepEqual(
    committed.workflows['build-prepare.yml'].when.map(({ input, is, grants }) => [input, is, grants]),
    [
      ['reserve-tag', 'true', { contents: 'write' }],
      ['require-green-workflow', 'set', { actions: 'read' }],
      ['require-green-dispatch', 'true', { actions: 'write' }],
    ],
  );
});

/** The resolved permissions of a caller whose one job calls NAME granting GRANT, through GitHub's rules. */
function callWith(name, grant) {
  const caller = {
    path: path.join(REPO, WORKFLOWS, 'synthetic-caller.yml'),
    text: JSON.stringify({ on: 'push', jobs: { call: { uses: `./${WORKFLOWS}/${name}`, permissions: grant } } }),
  };
  return jobPermissions({ caller, readWorkflow: workflowReader(new Map()), repositoryDefault: 'read' });
}

/** The level one below LEVEL among the levels SCOPE takes. */
function lower(scope, level) {
  const levels = ['none', ...SCOPES[scope]];
  return levels[levels.indexOf(level) - 1];
}

test('always is the least grant: exactly it starts every workflow, and any one scope a block asks for one level lower is refused', () => {
  const names = Object.keys(committed.workflows);
  assert.ok(names.length > 10, 'every callable workflow is in the table');
  for (const name of names) {
    const { always } = committed.workflows[name];
    assert.doesNotThrow(() => callWith(name, always), name);
    for (const [scope, level] of Object.entries(always)) {
      // A scope an inheriting job takes from INHERITED is no block's ask, so
      // GitHub starts the run without it: the job then fails at its step.
      if (INHERITED[name]?.always[scope] === level) continue;
      assert.throws(() => callWith(name, { ...always, [scope]: lower(scope, level) }), new RegExp(`asks for ${scope}: ${level}`), `${name} ${scope}`);
    }
  }
});

test('a hand-written always scope is held by no block, so GitHub alone would not refuse the run', () => {
  assert.doesNotThrow(() => callWith('build-prepare.yml', {}));
});

test('run as a program, the check passes on the committed file', () => {
  // The environment spreads process.env so the coverage directory the test
  // runner sets reaches the child.
  const result = spawnSync(process.execPath, [SCRIPT, '--check'], { encoding: 'utf8', env: { ...process.env } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
});

test('imported, it runs nothing', () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(SCRIPT)}); console.log('imported');`], {
    encoding: 'utf8',
    env: { ...process.env },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'imported\n');
});
