// This family is pnpm-only: the shared workflows install with pnpm, the
// contract requires pnpm-lock.yaml, and the native cache key is read out of it.
// An app that comes on npm, yarn or bun is moved over by sync-tooling, and this
// module is what it reads to decide how: which manager the app is on, which of
// its scripts call that manager and what they become, and what it leaves for a
// human.
//
// The lockfile is converted with `pnpm import`, which keeps every version npm
// or yarn resolved; bun's has no importer, so a bun app is resolved afresh
// within its package.json ranges.

import type { PackageJson } from './sync-dependencies.mts';

/** Each other manager's lockfiles. */
export const LOCKFILES: Record<string, string> = {
  'package-lock.json': 'npm',
  'npm-shrinkwrap.json': 'npm',
  'yarn.lock': 'yarn',
  'bun.lockb': 'bun',
  'bun.lock': 'bun',
};

/** The managers `pnpm import` reads the lockfile of. */
const IMPORTABLE = new Set(['npm', 'yarn']);

/** Files of the other managers that may hold settings a human should carry over, or drop. */
export const LEFTOVERS = ['.yarnrc.yml', '.yarnrc', '.yarn', '.pnp.cjs', '.pnp.loader.mjs', 'bunfig.toml'];

// yarn's own commands: `yarn <one of these>` is not a script or a program.
const YARN_OWN = new Set([
  'add',
  'remove',
  'upgrade',
  'up',
  'why',
  'workspace',
  'workspaces',
  'dlx',
  'info',
  'link',
  'unlink',
  'global',
  'config',
  'cache',
  'set',
  'plugin',
  'init',
  'pack',
  'publish',
  'version',
  'npm',
  'constraints',
  'explain',
]);

// A command starts the line or follows a separator; it ends the same way.
const AT = '(^|[\\s;&|(])';
const END = '(?=$|[\\s;&|)])';
const on = (pattern: string) => new RegExp(`${AT}${pattern}`, 'g');

/** One script's command with each unambiguous call to npm, npx or yarn made pnpm's. */
export function toPnpm(command: string): string {
  return command
    .replace(on(`npm ci${END}`), '$1pnpm install --frozen-lockfile')
    .replace(on(`npm (?:install|i)(?= *(?:$|[;&|)]))`), '$1pnpm install')
    .replace(on('npm run(?:-script)? (?=[A-Za-z])'), '$1pnpm ')
    .replace(on(`npm (test|start|stop|restart)${END}`), '$1pnpm $2')
    .replace(on(`npx ([A-Za-z][\\w.-]*)${END}`), '$1pnpm exec $2')
    .replace(on('yarn run (?=[A-Za-z])'), '$1pnpm ')
    .replace(on(`yarn install${END}`), '$1pnpm install')
    .replace(on('yarn(?= *(?:$|[;&|)]))'), '$1pnpm install')
    .replace(on('yarn ([A-Za-z][\\w:.-]*)'), (all, before: string, word: string) =>
      YARN_OWN.has(word) ? all : `${before}pnpm ${word}`,
    );
}

const OTHER = new RegExp(`${AT}(npm|npx|yarn|bun|bunx)${END}`);

/** An app's scripts moved to pnpm, as pnpmScripts gives them. */
export interface PnpmScripts {
  rewritten: Record<string, string>;
  changed: { name: string; have: string; want: string }[];
  stillOtherManager: { name: string; command: string }[];
}

/** How to move an app to pnpm, as migrationPlan gives it. */
export interface MigrationPlan {
  manager: string;
  lockfiles: string[];
  importLockfile: boolean;
  resolvesAfresh: boolean;
  scripts: PnpmScripts;
  workspaces: string[] | null;
  workspacesToMoveByHand: boolean;
  hasOverrides: boolean;
  leftovers: string[];
}

/**
 * The scripts made pnpm's, as `{ rewritten, changed, stillOtherManager }`:
 * `rewritten` is every script after the move, `changed` each one rewritten
 * (`{ name, have, want }`), `stillOtherManager` each one that still calls
 * another manager after it (`{ name, command }`), for a human.
 */
export function pnpmScripts(scripts: Record<string, string> = {}): PnpmScripts {
  const out: Record<string, string> = {};
  const changed: PnpmScripts['changed'] = [];
  const stillOtherManager: PnpmScripts['stillOtherManager'] = [];
  for (const [name, command] of Object.entries(scripts)) {
    const want = toPnpm(command);
    out[name] = want;
    if (want !== command) changed.push({ name, have: command, want });
    if (OTHER.test(want)) stillOtherManager.push({ name, command: want });
  }
  return { rewritten: out, changed, stillOtherManager };
}

/** The workspace globs of an npm or yarn `workspaces` field, either form, or null. */
export function workspacePackages(pkg: PackageJson): string[] | null {
  const list = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages;
  return Array.isArray(list) && list.length > 0 ? list : null;
}

/** pnpm-workspace.yaml for those globs. */
export const workspaceYaml = (packages: readonly string[]): string =>
  `packages:\n${packages.map((glob) => `  - '${glob}'`).join('\n')}\n`;

/**
 * How to move the app at hand to pnpm, or null when it is on pnpm already:
 * `{ manager, lockfiles, importLockfile, resolvesAfresh, scripts, workspaces,
 * workspacesToMoveByHand, hasOverrides, leftovers }`; `resolvesAfresh` is a
 * bun lockfile pnpm cannot import.
 * `exists(name)` says whether a file of the app's root exists. The manager is
 * the one `packageManager` names, else the one whose lockfile is there. With a
 * pnpm-lock.yaml already beside it, another lockfile is stale: it goes, and
 * nothing is imported. `workspaces` is the globs to move into a new
 * pnpm-workspace.yaml (null with none, or with that file there already).
 */
export function migrationPlan(pkg: PackageJson, exists: (name: string) => boolean): MigrationPlan | null {
  const lockfiles = Object.keys(LOCKFILES).filter((name) => exists(name));
  const named = /^(npm|yarn|bun)@/.exec(pkg.packageManager ?? '')?.[1] ?? null;
  const manager = named ?? (lockfiles.length > 0 ? (LOCKFILES[lockfiles[0] as string] as string) : null);
  if (manager === null) return null;
  const pnpmLock = exists('pnpm-lock.yaml');
  const packages = workspacePackages(pkg);
  return {
    manager,
    lockfiles,
    importLockfile:
      IMPORTABLE.has(manager) && !pnpmLock && lockfiles.some((name) => IMPORTABLE.has(LOCKFILES[name] as string)),
    resolvesAfresh: !pnpmLock && lockfiles.some((name) => LOCKFILES[name] === 'bun'),
    scripts: pnpmScripts(pkg.scripts),
    workspaces: packages && !exists('pnpm-workspace.yaml') ? packages : null,
    workspacesToMoveByHand: packages !== null && exists('pnpm-workspace.yaml'),
    hasOverrides: pkg.overrides !== undefined,
    leftovers: LEFTOVERS.filter((name) => exists(name)),
  };
}

/** `pkg` on pnpm `version`: packageManager set, the scripts rewritten, `workspaces` gone once moved. */
export function migratedPackage(
  pkg: PackageJson,
  plan: Pick<MigrationPlan, 'scripts' | 'workspaces'>,
  version: string,
): PackageJson {
  const out = { ...pkg, packageManager: `pnpm@${version}` };
  if (pkg.scripts) out.scripts = plan.scripts.rewritten;
  if (plan.workspaces) delete out.workspaces;
  return out;
}

/** What a human still has to do after the move, one line each. */
export function migrationNotes(plan: MigrationPlan): string[] {
  return [
    ...(plan.resolvesAfresh
      ? [
          "bun's lockfile has no importer: pnpm resolves the versions afresh, within package.json's ranges; compare before you commit",
        ]
      : []),
    ...plan.scripts.stillOtherManager.map(
      ({ name, command }) => `the "${name}" script still calls another package manager ("${command}"): make it pnpm's`,
    ),
    ...(plan.workspacesToMoveByHand
      ? ['package.json has "workspaces" and pnpm-workspace.yaml exists: put the globs under its packages: by hand']
      : []),
    ...(plan.hasOverrides
      ? [
          'package.json has npm "overrides": pnpm reads overrides from pnpm-workspace.yaml, in its own syntax; move them by hand',
        ]
      : []),
    ...plan.leftovers.map(
      (name) =>
        `${name} belongs to ${name.includes('bun') ? 'bun' : 'yarn'}: carry over any setting pnpm needs, then delete it`,
    ),
  ];
}
