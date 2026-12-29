import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stubModules } from '../fixtures/stubs/register.mjs';

// oxlint is the app's; its defineConfig is a stand-in that returns what it is given.
stubModules({ oxlint: 'oxlint.mjs' });

const {
  atRef,
  existingRef,
  FILES,
  gitignoreMissing,
  gitignoreWith,
  IGNORED,
  includedSharedTargets,
  installsHooks,
  loopingScripts,
  MAKE_INCLUDE,
  makeBlock,
  makefileSynced,
  MISE_TOOLS,
  miseBlock,
  miseSynced,
  PREPARE,
  sharedTargets,
  starter,
  wantedCallers,
  wantedFiles,
  withoutE2e,
} = await import('../../src/lib/sync-files.mts');
const { check, defaultIo, readConsumer, readContract } = await import('../../src/bin/check-contract.mts');
const { readDevDependencies } = await import('../../src/lib/sync-dependencies.mts');
const { parseArgs: parseWorkflowNameArgs, problems: workflowNameProblems } = await import(
  '../../src/bin/check-workflow-names.mts'
);
// The starters import the presets by the package name, which resolves to the
// built copies under dist/; they are compared with those copies.
const { createOxlintConfig } = await import('@blinkbitcoin/app-tooling/presets/oxlint');
const { createJestConfig } = await import('@blinkbitcoin/app-tooling/expo/jest');

const scratch = mkdtempSync(path.join(tmpdir(), 'sync-files-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
const versions = JSON.parse(readFileSync(new URL('../../versions.json', import.meta.url), 'utf8'));
const profiles = (...names: string[]) => new Set(names);

// --- the starters ----------------------------------------------------------------

test('every starter under sync/files/ is one FILES names or the Makefile, and every one FILES names exists', () => {
  // The settings' starter is the package's own defaults file, outside sync/files/.
  const named = new Set([
    ...FILES.flatMap((file) => Object.values(file.from)).filter((from) => !from?.startsWith('../../')),
    'common/Makefile',
  ]);
  const onDisk = readdirSync(new URL('../../sync/files/', import.meta.url), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(fileURLToPath(new URL('../../sync/files/', import.meta.url)), path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join('/'),
    );
  assert.deepEqual([...named].toSorted(), onDisk.toSorted());
  for (const file of FILES)
    for (const from of Object.values(file.from))
      assert.equal(path.basename(from as string), path.basename(file.path), from);
  assert.equal(
    starter('../../security-settings.json'),
    readFileSync(new URL('../../security-settings.json', import.meta.url), 'utf8'),
  );
});

const CONFIG = FILES.filter((file) => !file.path.startsWith('.github/')).map((file) => file.path);

test('an Expo app gets every configuration file, Jest only with unit and the security settings only with security; a bare app has its own Jest', () => {
  const paths = (app: Parameters<typeof wantedFiles>[0]) => wantedFiles(app).map((file) => file.path);
  assert.deepEqual(paths({ stack: 'expo', profiles: profiles('checks', 'unit', 'security') }), CONFIG);
  assert.ok(!paths({ stack: 'expo', profiles: profiles('checks') }).includes('jest.config.ts'));
  assert.ok(!paths({ stack: 'expo', profiles: profiles('checks', 'unit') }).includes('security-settings.json'));
  assert.deepEqual(
    paths({ stack: 'bare', profiles: profiles('checks', 'unit', 'security') }),
    CONFIG.filter((name) => name !== 'jest.config.ts'),
  );
  assert.deepEqual(wantedFiles({ stack: 'bare', profiles: profiles('checks') })[0], {
    path: 'oxlint.config.mts',
    from: 'bare/oxlint.config.mts',
  });
});

// --- the CI callers ------------------------------------------------------------

const fixture = (consumer: string, name: string) =>
  readFileSync(new URL(`../../../../test/fixtures/${consumer}/.github/workflows/${name}`, import.meta.url), 'utf8');

test('every app gets the callers whatever its profiles; the web export and deploy only on Expo with react-native-web', () => {
  const paths = (stack: string, deps?: Record<string, string>) => wantedCallers(stack, deps).map((file) => file.path);
  const common = [
    'ci.yml',
    'ci-code-scanning.yml',
    'ci-dependency-age.yml',
    'pr-title.yml',
    'pr-closed.yml',
    'ci-security.yml',
  ].map((name) => `.github/workflows/${name}`);
  assert.deepEqual(paths('expo'), common);
  assert.deepEqual(paths('expo', { 'react-native-web': '0.21.0' }), [
    ...common,
    '.github/workflows/ci-web.yml',
    '.github/workflows/cd-web.yml',
  ]);
  assert.deepEqual(paths('bare', { 'react-native-web': '0.21.0' }), common);
  assert.equal(wantedCallers('bare')[0]?.from, 'bare/workflows/ci.yml');
});

test("the callers are the guide's examples: the fixtures' files, the Expo ci.yml without the fixture's own mock API hooks", () => {
  for (const name of [
    'ci-code-scanning.yml',
    'ci-dependency-age.yml',
    'pr-title.yml',
    'pr-closed.yml',
    'ci-security.yml',
  ]) {
    assert.equal(starter(`common/workflows/${name}`), fixture('consumer-min', name), name);
  }
  for (const name of ['ci-web.yml', 'cd-web.yml'])
    assert.equal(starter(`expo/workflows/${name}`), fixture('consumer-min', name), name);
  assert.equal(starter('bare/workflows/ci.yml'), fixture('consumer-bare', 'ci.yml'));
  const hooks = /^ {6}e2e-(setup|teardown)-script: .*\n/gm;
  assert.notEqual(
    fixture('consumer-min', 'ci.yml').match(hooks),
    null,
    'the fixture still has the hooks the starter drops',
  );
  assert.equal(starter('expo/workflows/ci.yml'), fixture('consumer-min', 'ci.yml').replace(hooks, ''));
});

test('existingRef is the ref the first shared-workflows call pins, with its version comment; null with none', () => {
  const caller = (ref: string) => ({
    text: `jobs:\n  a:\n    uses: actions/checkout@v7\n  b:\n    uses: blinkbitcoin/shared-workflows/.github/workflows/check.yml@${ref}\n`,
  });
  assert.equal(existingRef([]), null);
  assert.equal(existingRef([{ text: 'jobs: {}\n' }]), null);
  assert.equal(existingRef([{ text: '' }, caller('v0')]), 'v0');
  const sha = 'a'.repeat(40);
  assert.equal(existingRef([caller(`${sha} # v0.30.0`)]), `${sha} # v0.30.0`);
  assert.equal(existingRef([caller(`${sha}   #v0.30.0`)]), `${sha} # v0.30.0`);
});

test("atRef moves every shared-workflows call to the ref, replacing the starters' # vX.Y.Z, and leaves the starters' release pin without one", () => {
  const text = starter('expo/workflows/ci.yml');
  const pin = '3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0';
  const calls = (moved: string) => moved.split('\n').filter((line) => line.includes('blinkbitcoin/shared-workflows/'));
  assert.equal(atRef(text, null), text);
  assert.equal(calls(text).length, 4);
  for (const line of calls(text)) assert.ok(line.endsWith(`@${pin}`), line);
  const sha = 'c'.repeat(40);
  const moved = atRef(text, `${sha} # v0.31.0`);
  assert.equal(calls(moved).length, 4);
  for (const line of calls(moved)) {
    assert.ok(line.endsWith(`@${sha} # v0.31.0`), line);
    assert.equal(line.split('#').length, 2, `one version comment, not the starter's beside the ref's: ${line}`);
  }
  const bare = atRef(text, 'main');
  for (const line of calls(bare)) assert.ok(line.endsWith('@main'), `a bare ref drops the starter's # vX.Y.Z: ${line}`);
  assert.equal(atRef(bare, `${sha} # v0.31.0`), moved, 'a caller already at a pin is moved again');
});

// --- the Makefile --------------------------------------------------------------

const ALL = {
  checks: ['check:types', 'check:lint', 'check:format', 'check:unused', 'check:spell', 'check:docs', 'check:ci'],
  unit: ['test:coverage'],
};

test('withoutE2e takes the e2e job out of each ci.yml starter, the badges reporting E2E skipped, and leaves a caller without one as it is', () => {
  for (const stack of ['expo', 'bare']) {
    const from = wantedCallers(stack)[0]?.from as string;
    const out = withoutE2e(starter(from));
    assert.ok(
      !out.includes('  e2e:') &&
        !out.includes('test-e2e.yml') &&
        !out.includes('needs.e2e') &&
        !out.includes('vars.E2E_IOS'),
      from,
    );
    assert.ok(out.endsWith('\n') && !out.endsWith('\n\n'), `${from} keeps one final newline`);
    assert.ok(
      out.includes(
        'uses: blinkbitcoin/shared-workflows/.github/workflows/test-unit.yml@3ec826bdaf20eaed38774915bd9924ca447c9538 # v0.34.0\n',
      ),
      from,
    );
  }
  const badges = withoutE2e(starter('expo/workflows/ci.yml'));
  assert.ok(badges.includes('    needs: [checks, unit]\n    # always()'));
  assert.ok(badges.includes('      e2e-result: skipped # no E2E job until .maestro/ holds a flow\n'));
  assert.ok(
    badges.includes("      needs.unit.result != 'cancelled' &&\n      needs.checks.outputs.docs-only != 'true'"),
  );
  const plain = starter('common/workflows/pr-title.yml');
  assert.equal(withoutE2e(plain), plain);
});

test('withoutE2e throws when the starter refers to the e2e job in a way it does not know', () => {
  const text = 'jobs:\n  e2e:\n    uses: x\n  after:\n    if: needs.e2e.outputs.done\n';
  assert.throws(() => withoutE2e(text), /withoutE2e: the starter still refers to the e2e job/);
});

test('sync/app.mk has a target for every gate script, named for it, running it; check:ci, which runs make, runs the commands', () => {
  const shared = sharedTargets();
  const mk = readFileSync(new URL('../../sync/app.mk', import.meta.url), 'utf8');
  for (const name of [
    'check:types',
    'check:lint',
    'check:format',
    'check:unused',
    'check:spell',
    'check:docs',
    'check:licenses',
    'check:expo-health',
    'check:audit',
    'check:secrets',
    'check:generated',
    'check:prebuild',
    'check:release',
    'test:app',
    'test:coverage',
    'test:scripts',
    'build:web',
  ]) {
    const target = name.replaceAll(':', '-');
    assert.ok(shared.has(target), target);
    assert.match(mk, new RegExp(`^${target}:.*\\n\\tpnpm ${name}$`, 'm'), target);
  }
  assert.doesNotMatch(mk, /^\tpnpm check:ci$/m, 'make check-ci calling pnpm check:ci would loop');
  for (const aggregate of ['check', 'check-code', 'ci'])
    assert.ok(!shared.has(aggregate), `${aggregate} is the app's block`);
  assert.deepEqual(sharedTargets('a: b ## x\nB := 1\n\tc:\nd:\n'), new Set(['a', 'd']));
});

test("every starter caller passes check-workflow-names with the groups sync/app.mk's check-ci gives it", () => {
  const mk = readFileSync(new URL('../../sync/app.mk', import.meta.url), 'utf8');
  const line = /^\tpnpm exec check-workflow-names (.+)$/m.exec(mk);
  assert.ok(line, 'check-ci runs check-workflow-names');
  const { groups } = parseWorkflowNameArgs((line[1] as string).split(' '), '/');
  assert.deepEqual(
    groups.map(({ prefix, display }) => `${prefix}=${display}`),
    ['ci=CI', 'cd=CD', 'pr=PR'],
  );
  const callers = FILES.filter((file) => file.path.startsWith('.github/workflows/')).flatMap((file) =>
    Object.values(file.from).map((from) => ({ file: path.basename(file.path), text: starter(from as string) })),
  );
  assert.deepEqual(workflowNameProblems(callers, groups), []);
  assert.ok(
    callers.some(({ file }) => file.startsWith('pr-')) && callers.some(({ file }) => file.startsWith('cd-')),
    'each group has a caller',
  );
});

test('every sync/app.mk target is in a prefix family, or one of the words every repository has', () => {
  const families = ['check', 'test', 'build', 'gen', 'fix', 'verify', 'setup', 'show', 'sync'];
  const words = ['help', 'install', 'setup', 'doctor', 'test'];
  for (const target of sharedTargets()) {
    const family = target.split('-')[0];
    assert.ok(
      words.includes(target) || (target.includes('-') && families.includes(family as string)),
      `${target} is in no family`,
    );
  }
  const header = readFileSync(new URL('../../sync/app.mk', import.meta.url), 'utf8').split('\n.DEFAULT_GOAL')[0];
  for (const family of families)
    assert.match(header as string, new RegExp(`\`${family}-\``), `the header does not name ${family}-`);
});

test("includedSharedTargets is sync/app.mk's targets when the Makefile includes it and the package is installed; none otherwise", () => {
  const files = (map: Record<string, string>) => (file: string) => map[path.relative('/app', file)] ?? null;
  const mk = 'node_modules/@blinkbitcoin/app-tooling/sync/app.mk';
  assert.deepEqual(
    includedSharedTargets('/app', files({ Makefile: `${MAKE_INCLUDE}\n`, [mk]: 'doctor: ## D\n\ttrue\n' })),
    new Set(['doctor']),
  );
  assert.deepEqual(includedSharedTargets('/app', files({ Makefile: `${MAKE_INCLUDE}\n` })), new Set(), 'not installed');
  assert.deepEqual(
    includedSharedTargets('/app', files({ Makefile: 'include other.mk\n', [mk]: 'doctor:\n' })),
    new Set(),
  );
  assert.deepEqual(includedSharedTargets('/app', files({})), new Set(), 'no Makefile');
});

test('loopingScripts names each script that runs a shared target whose only recipe line runs that script', () => {
  const mk = 'check-docs: ## Docs\n\tpnpm check:docs\n\ncheck-ci: ## CI\n\tpnpm check:ci\n\tpnpm exec other\n';
  const scripts = {
    'check:docs': ' make check-docs ',
    'check:ci': 'make check-ci',
    other: 'make check-docs',
    plain: 'tsc',
    bare: 'make',
  };
  assert.deepEqual(loopingScripts(scripts, mk), ['check:docs']);
  assert.deepEqual(
    loopingScripts({ 'check:docs': 'make check-docs', test: 'make test-unit' }),
    ['check:docs', 'test'],
    'the shared file',
  );
});

test('makeBlock aggregates the gates CI runs, fast ones under check-code, and gives a renamed script its own target', () => {
  const block = makeBlock({ checks: [...ALL.checks, 'lint:mine'], unit: ['test:coverage', 'test:mine'] }).split('\n');
  assert.ok(block[0]?.startsWith('# app-tooling:start'));
  assert.equal(block.at(-1), '# app-tooling:end');
  assert.ok(
    block.includes(
      'check-code: check-types check-lint check-format check-unused check-spell ## The fast gates CI runs: types, lint, format, unused, spell',
    ),
  );
  assert.ok(
    block.includes('check: check-code check-docs check-ci lint-mine ## Every static gate the check workflow runs'),
  );
  assert.ok(block.includes('ci: check test-coverage test-mine ## Everything CI runs except E2E'));
  assert.ok(
    block.includes('lint-mine: ## The "lint:mine" script, which CI runs') && block.includes('\tpnpm lint:mine'),
  );
  assert.ok(block.includes('.PHONY: check-code check ci lint-mine test-mine'));
  const none = makeBlock({ checks: ['check:docs'], unit: [] });
  assert.match(none, /^check-code: ## The fast gates CI runs: none$/m, 'check-code is there for make test');
  assert.match(none, /^ci: check ## /m);
});

test('a missing Makefile is the starter with the block; one with the include gets the block after it, then keeps it current', () => {
  const block = makeBlock(ALL);
  const fresh = makefileSynced(null, block);
  assert.deepEqual(fresh, { text: `${starter('common/Makefile')}\n${block}\n`, foreign: false });
  assert.ok(starter('common/Makefile').split('\n').includes(MAKE_INCLUDE));
  assert.deepEqual(makefileSynced(fresh.text, block), { text: null, foreign: false });
  const own = `SHELLCHECK_PATHS := scripts tools\n${MAKE_INCLUDE}\n\nrun: ## Run\n\tpnpm start\n`;
  const synced = makefileSynced(own, block).text;
  assert.equal(synced, `SHELLCHECK_PATHS := scripts tools\n${MAKE_INCLUDE}\n\n${block}\n\nrun: ## Run\n\tpnpm start\n`);
  const narrower = makeBlock({ checks: ['check:docs'], unit: [] });
  assert.equal(
    makefileSynced(synced, narrower).text,
    synced.replace(block, narrower),
    'the block is replaced in place',
  );
});

test("a Makefile without the include is the app's own, left alone", () => {
  assert.deepEqual(makefileSynced('check: ## Mine\n\ttrue\n', makeBlock(ALL)), { text: null, foreign: true });
  assert.deepEqual(
    makefileSynced(`# ${MAKE_INCLUDE}\n`, makeBlock(ALL)),
    { text: null, foreign: true },
    'a comment is not the include',
  );
});

test('each oxlint starter is the preset, with Expo for an Expo app and without for a bare one', async () => {
  const { default: expo } = await import('../../sync/files/expo/oxlint.config.mts');
  const { default: bare } = await import('../../sync/files/bare/oxlint.config.mts');
  assert.deepStrictEqual(expo, createOxlintConfig());
  assert.deepStrictEqual(bare, createOxlintConfig({ stack: 'bare' }));
});

test('the Jest starter is the preset with nothing of its own', async () => {
  const { default: jest } = await import('../../sync/files/expo/jest.config.ts');
  assert.deepStrictEqual(jest, createJestConfig());
});

test('the Biome starter extends the preset under the schema of the pinned Biome, and excludes .workflows itself', () => {
  const biome = JSON.parse(starter('common/biome.json'));
  assert.deepEqual(biome.extends, ['@blinkbitcoin/app-tooling/presets/biome']);
  // The preset already excludes it; the starter names it too, so an older
  // check-contract, which reads the file alone, finds it as the template's does.
  assert.deepEqual(biome.files.includes, ['!**/.workflows']);
  assert.equal(
    biome.$schema,
    `https://biomejs.dev/schemas/${readDevDependencies().pins['@biomejs/biome']}/schema.json`,
  );
});

test('each TypeScript starter extends the shared base and excludes the checkouts', () => {
  for (const from of ['expo/tsconfig.json', 'bare/tsconfig.json']) {
    const tsconfig = JSON.parse(starter(from));
    assert.ok(tsconfig.extends.includes('@blinkbitcoin/app-tooling/presets/tsconfig.base.json'), from);
    for (const dir of IGNORED) assert.ok(tsconfig.exclude.includes(dir), `${from} does not exclude ${dir}`);
  }
});

// A bare app commits its Xcode project, whose generated object identifiers
// read as misspellings to typos; an Expo app has no ios/ in git, so the line
// costs it nothing.
test('the typos starter skips the checkouts and an Xcode project file', () => {
  const exclude = starter('common/typos.toml').match(/^extend-exclude = (\[.*\])$/m)?.[1];
  assert.deepEqual(JSON.parse(exclude as string), [...IGNORED.map((dir) => `${dir}/`), '*.pbxproj']);
});

test("the lefthook starter is the template's own file, and commitlint extends the preset", () => {
  assert.equal(
    starter('common/lefthook.yml'),
    readFileSync(new URL('../fixtures/template/lefthook/future.yml', import.meta.url), 'utf8'),
  );
  assert.match(
    starter('common/commitlint.config.mjs'),
    /extends: \['@blinkbitcoin\/app-tooling\/presets\/commitlint'\]/,
  );
});

test('an app made of the starters meets every ignore row of the contract, on either stack', () => {
  for (const stack of ['expo', 'bare']) {
    const dir = path.join(scratch, `starters-${stack}`);
    mkdirSync(dir, { recursive: true });
    const dependencies = stack === 'expo' ? { expo: '~58.0.0' } : { 'react-native': '0.85.3' };
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'app', dependencies }));
    const written = wantedFiles({ stack, profiles: profiles('checks', 'unit') });
    for (const file of written) writeFileSync(path.join(dir, file.path), starter(file.from));
    writeFileSync(path.join(dir, '.gitignore'), gitignoreWith(null, IGNORED));
    const consumer = readConsumer(dir, { ...defaultIo, tracked: () => false });
    const rows = check(readContract(), consumer).filter(({ req }) => req.kind.startsWith('ignores-workflows'));
    assert.ok(rows.length >= 7, `${stack}: ${rows.length} rows`);
    // A row for a file this stack does not get (a bare app's Jest is its own) is skipped.
    const gets = (target: string) => target === '.gitignore' || written.some((file) => file.path === target);
    for (const { req, level, reason } of rows)
      assert.equal(level, gets(req.target as string) ? 'ok' : 'skip', `${stack}: ${req.id}: ${reason}`);
  }
});

// --- .gitignore ----------------------------------------------------------------

test('gitignoreMissing accepts a line for the directory or a parent, anchored or not, with or without its slash', () => {
  assert.deepEqual(gitignoreMissing(null), IGNORED);
  assert.deepEqual(gitignoreMissing(''), IGNORED);
  assert.deepEqual(gitignoreMissing('node_modules/\n.workflows\n'), ['.claude/worktrees']);
  assert.deepEqual(gitignoreMissing('/.workflows/\n.claude/\n'), []);
  assert.deepEqual(gitignoreMissing('.workflows/\n/.claude/worktrees\n'), []);
  assert.deepEqual(
    gitignoreMissing('# .workflows\n.claude/worktrees-old\n'),
    IGNORED,
    'a comment or a longer name is not the directory',
  );
});

test('gitignoreWith appends the missing lines under one comment, keeping the text before it', () => {
  const block = "# The shared checks' checkouts (sync-tooling)\n/.workflows/\n";
  assert.equal(gitignoreWith(null, ['.workflows']), block);
  assert.equal(gitignoreWith('', ['.workflows']), block);
  assert.equal(gitignoreWith('node_modules/\n', ['.workflows']), `node_modules/\n\n${block}`);
  assert.equal(gitignoreWith('node_modules/', ['.workflows']), `node_modules/\n\n${block}`);
  assert.deepEqual(gitignoreMissing(gitignoreWith('dist/', IGNORED)), []);
});

// --- .mise.toml ----------------------------------------------------------------

const BLOCK = miseBlock();
const FLOOR = `min_version = "${versions.minimums.mise}"`;

test('the block holds the tools the shared hooks run, at the versions versions.json pins', () => {
  assert.deepEqual(MISE_TOOLS, ['typos', 'gitleaks']);
  for (const tool of MISE_TOOLS) assert.ok(BLOCK.includes(`\n${tool} = "${versions.tools[tool].version}"\n`), tool);
  const hooks = readFileSync(new URL('../../presets/lefthook.yml', import.meta.url), 'utf8');
  for (const tool of MISE_TOOLS)
    assert.match(hooks, new RegExp(`mise exec -- ${tool} `), `the hooks no longer run ${tool}`);
  assert.equal(
    miseBlock({ tools: { typos: { version: '1' }, gitleaks: { version: '2' } }, minimums: { mise: '1' } })
      .split('\n')
      .slice(2, 4)
      .join(' '),
    'typos = "1" gitleaks = "2"',
  );
});

test('with no .mise.toml it writes node, pnpm and the block', () => {
  const { text, moved } = miseSynced(null);
  assert.equal(
    text,
    `${FLOOR}\n\n[tools]\nnode = "${versions.tools.node.version}"\npnpm = "${versions.tools.pnpm.version}"\n${BLOCK}\n`,
  );
  assert.deepEqual(moved, []);
});

test('a block already there is rewritten in place, and one in sync is left as it is', () => {
  const stale = `[tools]\nnode = "24"\n# app-tooling:start\ntypos = "0.1.0"\n# app-tooling:end\njava = "17"\n`;
  const synced = miseSynced(stale).text;
  assert.equal(synced, `${FLOOR}\n\n[tools]\nnode = "24"\n${BLOCK}\njava = "17"\n`);
  assert.equal(miseSynced(synced).text, synced);
});

test("the app's own lines for the block's tools move into it, at the end of [tools], before the next table", () => {
  // A comment directly above a moved line goes with it; one above another line stays.
  const app = `# tools\n[tools] # the toolchain\nnode = "24"\n# Spelling.\n# Pinned.\ntypos = "1.0.0"\n"gitleaks" = "8.0.0"\n# Ruby.\nruby = "3.3"\n\n[env]\nX = "1"\n`;
  const { text, moved } = miseSynced(app);
  assert.deepEqual(moved, ['typos', 'gitleaks']);
  assert.equal(
    text,
    `${FLOOR}\n\n# tools\n[tools] # the toolchain\nnode = "24"\n# Ruby.\nruby = "3.3"\n${BLOCK}\n\n[env]\nX = "1"\n`,
  );
  assert.equal(miseSynced(text).text, text);
  // [tools] as the last table.
  assert.equal(miseSynced('[tools]\nnode = "24"\n').text, `${FLOOR}\n\n[tools]\nnode = "24"\n${BLOCK}\n`);
});

test('a .mise.toml with no [tools] table gains one at its end', () => {
  assert.equal(miseSynced('[env]\nX = "1"\n').text, `${FLOOR}\n\n[env]\nX = "1"\n\n[tools]\n${BLOCK}\n`);
  assert.equal(miseSynced('[env]\nX = "1"').text, `${FLOOR}\n\n[env]\nX = "1"\n\n[tools]\n${BLOCK}\n`);
  assert.equal(miseSynced('').text, `${FLOOR}\n\n[tools]\n${BLOCK}\n`);
});

test("mise's own min_version carries the floor versions.json names, at the top level, and an app's own stricter line stays", () => {
  const tools = `[tools]\n${BLOCK}\n`;
  assert.equal(FLOOR, 'min_version = "2026.9.7"');
  // Too old: replaced in place (its comment goes with the old value); versions compare number by number.
  assert.equal(miseSynced(`min_version = "2024.1.0" # old\n${tools}`).text, `${FLOOR}\n${tools}`);
  assert.equal(miseSynced(`min_version = "2026.9"\n${tools}`).text, `${FLOOR}\n${tools}`);
  assert.equal(miseSynced(`min_version = "2026.9.6"\n${tools}`).text, `${FLOOR}\n${tools}`);
  // As much or more, or a form that is not a plain string: left as the app wrote it.
  for (const own of [
    'min_version = "2026.9.7"',
    'min_version = "2026.10.0"',
    'min_version = "2026.9.7.1"',
    'min_version = { hard = "2024.1.0" }',
  ]) {
    assert.equal(miseSynced(`${own}\n${tools}`).text, `${own}\n${tools}`);
  }
  // One under a table is that table's key, not mise's: the top level still gets its own.
  assert.equal(
    miseSynced('[settings]\nmin_version = "1"\n').text,
    `${FLOOR}\n\n[settings]\nmin_version = "1"\n\n${tools}`,
  );
  // Text that starts with a blank line gets no second one.
  assert.equal(miseSynced('\n[tools]\n').text, `${FLOOR}\n\n[tools]\n${BLOCK}\n`);
});

// --- the hooks -----------------------------------------------------------------

test('a prepare script installs the hooks when it runs lefthook install', () => {
  assert.equal(PREPARE, 'lefthook install');
  assert.equal(installsHooks(undefined), false);
  assert.equal(installsHooks('patch-package'), false);
  assert.equal(installsHooks('patch-package && lefthook install'), true);
});

// The guide shows each starter an app is given. An example that drifted from the
// file sync-tooling writes would be a promise nothing checks.
test('the consumer guide shows every starter as it is', () => {
  const guide = readFileSync(new URL('../../../../docs/consumer-guide.md', import.meta.url), 'utf8');
  const start = guide.indexOf('\n### sync-tooling\n');
  assert.notEqual(start, -1, 'the guide has a "sync-tooling" section');
  const section = guide.slice(start, guide.indexOf('\n## ', start + 1));
  const blocks = [...section.matchAll(/^```[a-z]*\n([\s\S]*?)^```$/gm)].map(([, body]) => body);
  for (const from of new Set([...FILES.flatMap((file) => Object.values(file.from)), 'common/Makefile'])) {
    // lefthook.yml is the template's own file, which the Expo presets section
    // shows; the callers are the guide's examples, held to the fixtures above;
    // the security settings are the package's defaults file, which the
    // security guide shows.
    if (from === 'common/lefthook.yml' || from?.includes('/workflows/') || from?.startsWith('../')) continue;
    assert.ok(blocks.includes(starter(from as string)), `the guide does not show sync/files/${from} as it is`);
  }
});

// An app runs `biome check` over what sync-tooling copies in, so a starter has
// to be in the shape the shared preset formats to, or every app inherits a
// formatting failure on its first sync. Biome is the version versions.json
// pins (apps run the one in sync/dev-dependencies/package.json, and the two
// are held equal), run from PATH over each file on standard input, so no copy
// of a starter is made and `biome.json` among them is not mistaken for this
// test's configuration.
const BIOME = /\.(json|jsonc|js|mjs|cjs|jsx|ts|mts|cts|tsx|css|graphql|html|md|yml|yaml)$/;

test("the Biome the starters' format test runs is the one apps run", () => {
  const pinned = versions.mise.find((entry: { tool: string }) => entry.tool === 'npm:@biomejs/biome')?.version;
  assert.equal(
    pinned,
    readDevDependencies().pins['@biomejs/biome'],
    'versions.json mise npm:@biomejs/biome and sync/dev-dependencies/package.json @biomejs/biome move together: set both to the same version',
  );
});

test('every starter Biome covers is in the shape the shared preset formats to', () => {
  const configuration = path.join(scratch, 'biome-shape');
  mkdirSync(configuration, { recursive: true });
  writeFileSync(
    path.join(configuration, 'biome.json'),
    JSON.stringify({
      extends: [fileURLToPath(new URL('../../presets/biome.json', import.meta.url))],
      vcs: { enabled: false },
    }),
  );
  const root = fileURLToPath(new URL('../../sync/files/', import.meta.url));
  const covered = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && BIOME.test(entry.name))
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'));
  assert.ok(covered.length > 10, 'the starters Biome covers were found');
  const unformatted = covered.filter((file) => {
    const original = readFileSync(path.join(root, file), 'utf8');
    const biome = spawnSync('biome', ['format', `--config-path=${configuration}`, `--stdin-file-path=${file}`], {
      input: original,
      encoding: 'utf8',
    });
    assert.equal(
      biome.error,
      undefined,
      `could not run biome (${biome.error?.message}): it is pinned in .mise.toml; run mise install, then make test-package`,
    );
    assert.equal(biome.status, 0, `biome refused ${file}:\n${biome.stderr}`);
    return biome.stdout !== original;
  });
  assert.deepEqual(unformatted, [], `not in Biome's shape (run biome format on them): ${unformatted.join(', ')}`);
});

test('existingRef and atRef read a quoted uses: value, and a rewrite keeps the quotes with the version comment after them', () => {
  const sha = 'c'.repeat(40);
  const quoted = (q: string, ref: string, comment = '') =>
    `jobs:\n  a:\n    uses: ${q}blinkbitcoin/shared-workflows/.github/workflows/check.yml@${ref}${q}${comment}\n`;
  for (const q of ['"', "'"]) {
    assert.equal(existingRef([{ text: quoted(q, sha, ' # v0.30.0') }]), `${sha} # v0.30.0`, q);
    assert.equal(existingRef([{ text: quoted(q, 'v0') }]), 'v0', q);
    assert.equal(atRef(quoted(q, 'v0'), `${sha} # v0.30.0`), quoted(q, sha, ' # v0.30.0'), `${q} to a SHA`);
    assert.equal(atRef(quoted(q, sha, ' # v0.30.0'), 'v1'), quoted(q, 'v1'), `${q} to a tag`);
  }
  assert.equal(atRef(quoted('', 'v0'), 'v1'), quoted('', 'v1'), 'a bare value stays bare');
});

test('wantedFiles includes .editorconfig, .gitattributes, and .git-blame-ignore-revs for both stacks', () => {
  for (const stack of ['expo', 'bare']) {
    const paths = wantedFiles({ stack, profiles: new Set(['checks']) }).map((f) => f.path);
    for (const file of ['.editorconfig', '.gitattributes', '.git-blame-ignore-revs']) {
      assert.ok(paths.includes(file), `${stack} should include ${file}`);
    }
  }
});
