import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  LEFTOVERS,
  LOCKFILES,
  migratedPackage,
  migrationNotes,
  migrationPlan,
  pnpmScripts,
  toPnpm,
  workspacePackages,
  workspaceYaml,
} from '../../src/lib/sync-package-manager.mts';

const files =
  (...names: string[]) =>
  (name: string) =>
    names.includes(name);

/** migrationPlan, for an app that has something to move. */
function moving(...given: Parameters<typeof migrationPlan>) {
  const plan = migrationPlan(...given);
  assert.ok(plan);
  return plan;
}

test('toPnpm makes each unambiguous npm, npx and yarn call pnpm’s', () => {
  const cases = {
    'npm run build && npm test': 'pnpm build && pnpm test',
    'npm run-script lint': 'pnpm lint',
    '(npm start); npm stop || npm restart': '(pnpm start); pnpm stop || pnpm restart',
    'npm ci': 'pnpm install --frozen-lockfile',
    'npm install': 'pnpm install',
    'npm i && tsc': 'pnpm install && tsc',
    'npx expo start': 'pnpm exec expo start',
    'yarn run build': 'pnpm build',
    yarn: 'pnpm install',
    'yarn && tsc': 'pnpm install && tsc',
    'yarn install --frozen-lockfile': 'pnpm install --frozen-lockfile',
    'yarn lint:fix': 'pnpm lint:fix',
  };
  for (const [have, want] of Object.entries(cases)) assert.equal(toPnpm(have), want, have);
});

test('toPnpm leaves what has no one pnpm meaning, and what only looks like a call', () => {
  for (const command of [
    'npm install foo',
    'npm run --silent x',
    'npx @scope/tool',
    'npx tool@1.2.3',
    'yarn add x',
    'yarn workspace a build',
    'yarn --frozen-lockfile',
    'bun run x',
    'npmx run y',
    'echo yarnish',
  ]) {
    assert.equal(toPnpm(command), command, command);
  }
});

test('pnpmScripts rewrites each script, and names the ones that still call another manager', () => {
  const { rewritten, changed, stillOtherManager } = pnpmScripts({
    a: 'npm run b',
    b: 'tsc',
    c: 'yarn add x',
    d: 'bunx thing',
  });
  assert.deepEqual(rewritten, { a: 'pnpm b', b: 'tsc', c: 'yarn add x', d: 'bunx thing' });
  assert.deepEqual(changed, [{ name: 'a', have: 'npm run b', want: 'pnpm b' }]);
  assert.deepEqual(stillOtherManager, [
    { name: 'c', command: 'yarn add x' },
    { name: 'd', command: 'bunx thing' },
  ]);
  assert.deepEqual(pnpmScripts(), { rewritten: {}, changed: [], stillOtherManager: [] });
});

test('workspacePackages reads either form of the field, and workspaceYaml writes them', () => {
  assert.deepEqual(workspacePackages({ workspaces: ['apps/*'] }), ['apps/*']);
  assert.deepEqual(workspacePackages({ workspaces: { packages: ['packages/*'], nohoist: [] } }), ['packages/*']);
  assert.equal(workspacePackages({ workspaces: [] }), null);
  assert.equal(workspacePackages({ workspaces: { nohoist: [] } }), null);
  assert.equal(workspacePackages({}), null);
  assert.equal(workspaceYaml(['apps/*', 'packages/*']), "packages:\n  - 'apps/*'\n  - 'packages/*'\n");
});

test('an app on pnpm has nothing to move; npm, yarn and bun are read from the lockfile or packageManager', () => {
  assert.equal(migrationPlan({}, files()), null);
  assert.equal(migrationPlan({ packageManager: 'pnpm@12.3.4' }, files('pnpm-lock.yaml')), null);
  assert.equal(moving({}, files('package-lock.json')).manager, 'npm');
  assert.equal(moving({}, files('npm-shrinkwrap.json')).manager, 'npm');
  assert.equal(moving({}, files('yarn.lock')).manager, 'yarn');
  assert.equal(moving({}, files('bun.lockb')).manager, 'bun');
  assert.equal(moving({ packageManager: 'yarn@4.5.0' }, files()).manager, 'yarn', 'named, with no lockfile yet');
  assert.equal(
    moving({ packageManager: 'yarn@1.22.22' }, files('package-lock.json')).manager,
    'yarn',
    'the field wins',
  );
  assert.deepEqual(Object.keys(LOCKFILES).toSorted(), [
    'bun.lock',
    'bun.lockb',
    'npm-shrinkwrap.json',
    'package-lock.json',
    'yarn.lock',
  ]);
});

test('the lockfile is imported for npm and yarn, resolved afresh for bun, and only dropped beside a pnpm-lock.yaml', () => {
  const npm = moving({ scripts: { a: 'npm test' } }, files('package-lock.json'));
  assert.deepEqual(
    { ...npm, scripts: npm.scripts.changed },
    {
      manager: 'npm',
      lockfiles: ['package-lock.json'],
      importLockfile: true,
      resolvesAfresh: false,
      scripts: [{ name: 'a', have: 'npm test', want: 'pnpm test' }],
      workspaces: null,
      workspacesToMoveByHand: false,
      hasOverrides: false,
      leftovers: [],
    },
  );
  assert.equal(moving({}, files('yarn.lock')).importLockfile, true);
  const bun = moving({}, files('bun.lock'));
  assert.deepEqual([bun.importLockfile, bun.resolvesAfresh], [false, true]);
  const stale = moving({}, files('package-lock.json', 'bun.lock', 'pnpm-lock.yaml'));
  assert.deepEqual(
    [stale.manager, stale.lockfiles, stale.importLockfile, stale.resolvesAfresh],
    ['npm', ['package-lock.json', 'bun.lock'], false, false],
  );
  assert.equal(
    moving({ packageManager: 'npm@10.0.0' }, files('bun.lock')).importLockfile,
    false,
    'npm named, nothing of npm to import',
  );
});

test('workspaces move into a new pnpm-workspace.yaml, or are left to a human beside an existing one', () => {
  const moved = moving({ workspaces: ['apps/*'] }, files('yarn.lock'));
  assert.deepEqual([moved.workspaces, moved.workspacesToMoveByHand], [['apps/*'], false]);
  const left = moving({ workspaces: ['apps/*'] }, files('yarn.lock', 'pnpm-workspace.yaml'));
  assert.deepEqual([left.workspaces, left.workspacesToMoveByHand], [null, true]);
});

test('migratedPackage sets packageManager and the scripts, and drops workspaces only once they moved', () => {
  const pkg = { name: 'a', scripts: { t: 'npm test' }, workspaces: ['apps/*'], packageManager: 'yarn@4.5.0' };
  const plan = moving(pkg, files('yarn.lock'));
  assert.deepEqual(migratedPackage(pkg, plan, '12.3.4'), {
    name: 'a',
    scripts: { t: 'pnpm test' },
    packageManager: 'pnpm@12.3.4',
  });
  assert.equal(pkg.workspaces.length, 1, 'the input is not changed');
  const kept = moving(pkg, files('yarn.lock', 'pnpm-workspace.yaml'));
  assert.deepEqual(migratedPackage(pkg, kept, '12.3.4').workspaces, ['apps/*']);
  assert.deepEqual(
    migratedPackage({ name: 'b' }, moving({}, files('yarn.lock')), '12.3.4'),
    { name: 'b', packageManager: 'pnpm@12.3.4' },
    'no scripts field is added',
  );
});

test('migrationNotes names everything a human still has to do, and nothing for a clean move', () => {
  assert.deepEqual(migrationNotes(moving({}, files('package-lock.json'))), []);
  const pkg = { scripts: { add: 'yarn add x' }, overrides: { a: '1' }, workspaces: ['apps/*'] };
  const notes = migrationNotes(moving(pkg, files('bun.lock', 'pnpm-workspace.yaml', '.yarnrc.yml', 'bunfig.toml')));
  assert.deepEqual(notes, [
    "bun's lockfile has no importer: pnpm resolves the versions afresh, within package.json's ranges; compare before you commit",
    'the "add" script still calls another package manager ("yarn add x"): make it pnpm\'s',
    'package.json has "workspaces" and pnpm-workspace.yaml exists: put the globs under its packages: by hand',
    'package.json has npm "overrides": pnpm reads overrides from pnpm-workspace.yaml, in its own syntax; move them by hand',
    '.yarnrc.yml belongs to yarn: carry over any setting pnpm needs, then delete it',
    'bunfig.toml belongs to bun: carry over any setting pnpm needs, then delete it',
  ]);
  assert.ok(LEFTOVERS.includes('.pnp.cjs'));
});
