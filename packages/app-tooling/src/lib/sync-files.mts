// The files sync-tooling manages in an app, beside package.json. Two kinds:
//
// - Created once when missing, then the app's: the configuration of each shared
//   check (sync/files/), each a few lines over the shared preset, so the rules
//   themselves stay current through the package while the app's own additions
//   stay in its file. An existing file is never touched. The CI callers are
//   among them: the consumer guide's own examples, pinned to the commit the
//   app's other callers already use.
// - Kept current: the lines .gitignore needs for the shared checkouts, appended
//   when missing; the mise tools the shared hooks run, between markers in
//   .mise.toml, rewritten on every run from versions.json; and the Makefile's
//   gate sets, between the same markers, from the contract.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { type App, applies } from './sync-dependencies.mts';

const APP_FILES = new URL('../../sync/files/', import.meta.url);
const VERSIONS = new URL('../../versions.json', import.meta.url);
const SHARED_MAKEFILE = new URL('../../sync/app.mk', import.meta.url);

/** A file an app may get, as FILES lists it; `from` is its starter per stack. */
export interface AppFile {
  path: string;
  from: Partial<Record<string, string>>;
  profile?: string;
  requires?: string;
}

/** A file an app of one stack gets, with the starter it is made from. */
export interface WantedFile {
  path: string;
  from: string;
}

/** versions.json, as far as the mise block reads it. */
export interface Versions {
  tools: Record<string, { version: string }>;
  minimums: { mise: string };
}

/** .mise.toml as it should be, as miseSynced gives it. */
export interface MiseSynced {
  text: string;
  moved: string[];
}

/** The package scripts CI runs, by contract profile. */
export interface Gates {
  checks: string[];
  unit: string[];
}

/** The Makefile as it should be, as makefileSynced gives it. */
export interface MakefileSynced {
  text: string | null;
  foreign: boolean;
}

/**
 * Each file an app may get: its path in the app, the starter for each stack it
 * applies to (under sync/files/), the contract profile that needs it (checks
 * when unset), and the dependency the app must have for it, when one.
 */
export const FILES: AppFile[] = [
  { path: 'oxlint.config.mts', from: { expo: 'expo/oxlint.config.mts', bare: 'bare/oxlint.config.mts' } },
  { path: 'biome.json', from: { expo: 'common/biome.json', bare: 'common/biome.json' } },
  { path: 'tsconfig.json', from: { expo: 'expo/tsconfig.json', bare: 'bare/tsconfig.json' } },
  { path: 'typos.toml', from: { expo: 'common/typos.toml', bare: 'common/typos.toml' } },
  { path: 'knip.json', from: { expo: 'common/knip.json', bare: 'common/knip.json' } },
  { path: 'lefthook.yml', from: { expo: 'common/lefthook.yml', bare: 'common/lefthook.yml' } },
  {
    path: 'commitlint.config.mjs',
    from: { expo: 'common/commitlint.config.mjs', bare: 'common/commitlint.config.mjs' },
  },
  { path: '.editorconfig', from: { expo: 'common/.editorconfig', bare: 'common/.editorconfig' } },
  { path: '.gitattributes', from: { expo: 'common/.gitattributes', bare: 'common/.gitattributes' } },
  {
    path: '.git-blame-ignore-revs',
    from: { expo: 'common/.git-blame-ignore-revs', bare: 'common/.git-blame-ignore-revs' },
  },
  { path: 'jest.config.ts', from: { expo: 'expo/jest.config.ts' }, profile: 'unit' },
  // The settings' starter is the package's own defaults file, which says to copy it.
  {
    path: 'security-settings.json',
    from: { expo: '../../security-settings.json', bare: '../../security-settings.json' },
    profile: 'security',
  },
  { path: '.github/workflows/ci.yml', from: { expo: 'expo/workflows/ci.yml', bare: 'bare/workflows/ci.yml' } },
  {
    path: '.github/workflows/ci-code-scanning.yml',
    from: { expo: 'common/workflows/ci-code-scanning.yml', bare: 'common/workflows/ci-code-scanning.yml' },
  },
  {
    path: '.github/workflows/ci-dependency-age.yml',
    from: { expo: 'common/workflows/ci-dependency-age.yml', bare: 'common/workflows/ci-dependency-age.yml' },
  },
  {
    path: '.github/workflows/pr-title.yml',
    from: { expo: 'common/workflows/pr-title.yml', bare: 'common/workflows/pr-title.yml' },
  },
  {
    path: '.github/workflows/pr-closed.yml',
    from: { expo: 'common/workflows/pr-closed.yml', bare: 'common/workflows/pr-closed.yml' },
  },
  {
    path: '.github/workflows/ci-security.yml',
    from: { expo: 'common/workflows/ci-security.yml', bare: 'common/workflows/ci-security.yml' },
  },
  // A web export, and its deploy, only for an app that renders on the web.
  { path: '.github/workflows/ci-web.yml', from: { expo: 'expo/workflows/ci-web.yml' }, requires: 'react-native-web' },
  { path: '.github/workflows/cd-web.yml', from: { expo: 'expo/workflows/cd-web.yml' }, requires: 'react-native-web' },
];

const isCaller = (file: AppFile) => file.path.startsWith('.github/workflows/');
const fits = (file: AppFile, stack: string, deps: Record<string, string>) =>
  Boolean(file.from[stack]) && (!file.requires || deps[file.requires] !== undefined);

/** The starter text of a sync/files/ entry. */
export const starter = (from: string): string => readFileSync(new URL(from, APP_FILES), 'utf8');

/**
 * The configuration files an app of this stack and these profiles gets, as
 * `[{ path, from }]`; `deps` is its dependencies, for a file that requires one.
 */
export function wantedFiles(app: App, deps: Record<string, string> = {}): WantedFile[] {
  return FILES.filter(
    (file) => !isCaller(file) && fits(file, app.stack, deps) && applies({ profile: file.profile }, app),
  ).map((file) => ({
    path: file.path,
    from: file.from[app.stack] as string,
  }));
}

/**
 * The CI callers an app of this stack gets, as `[{ path, from }]`. They decide
 * the profiles rather than follow them, so only the stack and `deps` choose.
 */
export function wantedCallers(stack: string, deps: Record<string, string> = {}): WantedFile[] {
  return FILES.filter((file) => isCaller(file) && fits(file, stack, deps)).map((file) => ({
    path: file.path,
    from: file.from[stack] as string,
  }));
}

// --- the callers' pin ----------------------------------------------------------

// A call, its value bare, "double-quoted" or 'single-quoted' as GitHub Actions
// takes it: the `uses:`, the quote (or ''), the workflow path, the ref, and the
// `# vX.Y.Z` after the closing quote.
const CALL =
  /(uses:\s*)(["']?)(blinkbitcoin\/shared-workflows\/\.github\/workflows\/[A-Za-z0-9_.-]+)@([^\s#"']+)\2(?:\s*#\s*(v\d+\.\d+\.\d+))?/;

/**
 * The ref the app's callers already pin, as written after the `@` (without
 * its quotes), with its `# vX.Y.Z` when they carry one; null when no caller
 * calls shared-workflows.
 */
export function existingRef(callers: readonly { text: string }[]): string | null {
  for (const { text } of callers) {
    const m = CALL.exec(text);
    if (m) return m[5] ? `${m[4]} # ${m[5]}` : (m[4] as string);
  }
  return null;
}

/**
 * A caller starter at the app's ref (`<ref>` or `<sha> # vX.Y.Z`): every call
 * moved to it, each keeping its quotes, its `# vX.Y.Z` replaced by the ref's
 * (or dropped, for a bare ref) after the closing quote; left at the starters'
 * own pin, the guide's release commit with its `# vX.Y.Z`, when there is none.
 */
export function atRef(text: string, ref: string | null): string {
  if (ref === null) return text;
  const [pin, version] = ref.split(' # ');
  const comment = version === undefined ? '' : ` # ${version}`;
  return text.replace(
    new RegExp(CALL.source, 'g'),
    (_all, uses: string, quote: string, call: string) => `${uses}${quote}${call}@${pin}${quote}${comment}`,
  );
}

// --- E2E before the first flow ---------------------------------------------------

const JOB = /^ {2}[A-Za-z0-9_-]+:\s*$/;

/**
 * A caller starter without its `e2e` job, for an app with no Maestro flow yet:
 * the job would make the contract's flows row block every run, and the row is
 * right to, since a suite of no flows proves nothing. The badges job then needs
 * the rest and reports E2E as skipped, which publishes no E2E badge. A starter
 * with no `e2e` job is returned as it is; one that still refers to the job
 * after it is taken out throws, so a change to the starter cannot leave a
 * caller that GitHub refuses.
 */
export function withoutE2e(text: string): string {
  const lines = text.split('\n');
  const start = lines.indexOf('  e2e:');
  if (start === -1) return text;
  let end = start + 1;
  while (end < lines.length - 1 && !JOB.test(lines[end] as string)) end++;
  const out = [...lines.slice(0, start), ...lines.slice(end)]
    .join('\n')
    .replace(
      /needs: \[([^\]]*)\]/g,
      (_all, list: string) =>
        `needs: [${list
          .split(',')
          .map((name) => name.trim())
          .filter((name) => name !== 'e2e')
          .join(', ')}]`,
    )
    .replace(/^ *needs\.e2e\.result != 'cancelled' &&\n/m, '')
    .replace('e2e-result: ${{ needs.e2e.result }}', 'e2e-result: skipped # no E2E job until .maestro/ holds a flow');
  if (out.includes('needs.e2e'))
    throw new Error(
      'withoutE2e: the starter still refers to the e2e job once it is taken out; teach withoutE2e the new reference',
    );
  return out;
}

// --- .gitignore ----------------------------------------------------------------

/** The directories no app commits: shared-workflows' checkout in CI, and Claude Code's worktrees. */
export const IGNORED = ['.workflows', '.claude/worktrees'];

/** The directory a .gitignore line ignores, without its anchoring slash or trailing slash. */
const ignoredBy = (line: string) => line.trim().replace(/^\//, '').replace(/\/$/, '');

/**
 * The entries of IGNORED that `text` (null when there is no .gitignore) does not
 * ignore. A line for the directory or one of its parents counts, anchored or
 * not, with or without its trailing slash.
 */
export function gitignoreMissing(text: string | null): string[] {
  const lines = (text ?? '').split('\n').map(ignoredBy);
  return IGNORED.filter((dir) => !lines.some((line) => line && (dir === line || dir.startsWith(`${line}/`))));
}

/** `text` with a line for each missing entry appended under one comment. */
export function gitignoreWith(text: string | null, missing: readonly string[]): string {
  const before = text === null || text === '' ? '' : text.endsWith('\n') ? `${text}\n` : `${text}\n\n`;
  return `${before}# The shared checks' checkouts (sync-tooling)\n${missing.map((dir) => `/${dir}/`).join('\n')}\n`;
}

// --- .mise.toml ----------------------------------------------------------------

/** The mise tools the shared hooks run: lefthook's pre-commit calls each through mise exec. */
export const MISE_TOOLS = ['typos', 'gitleaks'];
const START = '# app-tooling:start';
const END = '# app-tooling:end';

/** The block of [tools] lines sync-tooling owns, at the versions versions.json pins. */
export function miseBlock(versions: Versions = JSON.parse(readFileSync(VERSIONS, 'utf8')) as Versions): string {
  return [
    `${START} - the shared hooks' tools at the versions shared-workflows pins`,
    '# (versions.json). sync-tooling rewrites these lines on every run.',
    ...MISE_TOOLS.map((tool) => `${tool} = "${(versions.tools[tool] as { version: string }).version}"`),
    END,
  ].join('\n');
}

/** The major version versions.json pins for node and pnpm, for a .mise.toml made from nothing. */
function runtimeLines(versions: Versions) {
  return ['node', 'pnpm']
    .map((tool) => `${tool} = "${(versions.tools[tool] as { version: string }).version}"`)
    .join('\n');
}

/**
 * `text` (null when there is no .mise.toml) with the block in place, as
 * `{ text, moved }`: `text` is unchanged when it is in sync, and `moved` names
 * each tool of the block the app had declared on a line of its own, which the
 * block now holds instead (two lines for one key is a TOML error).
 */
export function miseSynced(
  text: string | null,
  versions: Versions = JSON.parse(readFileSync(VERSIONS, 'utf8')) as Versions,
): MiseSynced {
  const synced = miseToolsSynced(text, versions);
  return { ...synced, text: withMinVersion(synced.text, versions.minimums.mise) };
}

const MIN_VERSION = /^\s*min_version\s*=\s*"(\d+(?:\.\d+)*)"\s*(#.*)?$/;

/** A dotted version's parts, as numbers. */
const numbers = (version: string) => version.split('.').map(Number);

/** Whether dotted version `a` is older than `b`, compared number by number. */
function older(a: string, b: string) {
  const x = numbers(a);
  const y = numbers(b);
  const at = x.concat(y).findIndex((_, i) => (x[i] ?? 0) !== (y[i] ?? 0));
  return at !== -1 && (x[at] ?? 0) < (y[at] ?? 0);
}

/**
 * `text` with mise's own `min_version = "<floor>"` at its top level, before the
 * first table, so `mise install` with an older mise says to upgrade it. An app's
 * own line stays when it asks for as much or more, or is not a plain string.
 */
function withMinVersion(text: string, floor: string) {
  const lines = text.split('\n');
  // There is always a table: the [tools] one the block lives in.
  const table = lines.findIndex((line) => /^\s*\[/.test(line));
  const own = lines.slice(0, table).findIndex((line) => /^\s*min_version\s*=/.test(line));
  if (own === -1) return `min_version = "${floor}"\n${/^\s*$/.test(lines[0] as string) ? '' : '\n'}${text}`;
  const found = MIN_VERSION.exec(lines[own] as string);
  if (!found || !older(found[1] as string, floor)) return text;
  lines[own] = `min_version = "${floor}"`;
  return lines.join('\n');
}

function miseToolsSynced(text: string | null, versions: Versions): MiseSynced {
  const block = miseBlock(versions);
  if (text === null) return { text: `[tools]\n${runtimeLines(versions)}\n${block}\n`, moved: [] };
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start !== -1 && end > start) {
    return { text: `${text.slice(0, start)}${block}${text.slice(end + END.length)}`, moved: [] };
  }
  const lines = text.split('\n');
  const header = lines.findIndex((line) => /^\s*\[tools\]\s*(#.*)?$/.test(line));
  if (header === -1) {
    const base = text.endsWith('\n') || text === '' ? text : `${text}\n`;
    return { text: `${base}${base === '' ? '' : '\n'}[tools]\n${block}\n`, moved: [] };
  }
  // The section runs to the next table header; the block goes after its last
  // non-blank line, and the app's own line for a tool the block holds goes,
  // with the comment lines directly above it, which were about that line.
  let next = lines.findIndex((line, index) => index > header && /^\s*\[/.test(line));
  if (next === -1) next = lines.length;
  const owned = new RegExp(`^\\s*"?(${MISE_TOOLS.join('|')})"?\\s*=`);
  const moved: string[] = [];
  const section: string[] = [];
  for (const line of lines.slice(header + 1, next)) {
    const m = owned.exec(line);
    if (!m) {
      section.push(line);
      continue;
    }
    moved.push(m[1] as string);
    while (section.length > 0 && /^\s*#/.test(section.at(-1) as string)) section.pop();
  }
  let last = section.length;
  while (last > 0 && (section[last - 1] as string).trim() === '') last--;
  const rebuilt = [
    ...lines.slice(0, header + 1),
    ...section.slice(0, last),
    ...block.split('\n'),
    ...section.slice(last),
    ...lines.slice(next),
  ];
  return { text: rebuilt.join('\n'), moved };
}

// --- the Makefile --------------------------------------------------------------

/** The line that brings in the shared targets. */
export const MAKE_INCLUDE = 'include node_modules/@blinkbitcoin/app-tooling/sync/app.mk';

/** The targets sync/app.mk defines. */
export function sharedTargets(text: string = readFileSync(SHARED_MAKEFILE, 'utf8')): Set<string> {
  return new Set([...text.matchAll(/^([A-Za-z0-9_-]+):(?!=)/gm)].map((m) => m[1] as string));
}

/**
 * The scripts of `scripts` that loop through sync/app.mk: each runs `make T`,
 * where T's recipe there is `pnpm <that script>`. A Makefile written before the
 * include often had a script call its target, which then ran the commands.
 */
export function loopingScripts(
  scripts: Record<string, string>,
  text: string = readFileSync(SHARED_MAKEFILE, 'utf8'),
): string[] {
  const runs = new Map(
    [...text.matchAll(/^([A-Za-z0-9_-]+):.*\n\tpnpm (\S+)\n(?!\t)/gm)].map((m) => [m[1] as string, m[2] as string]),
  );
  return Object.entries(scripts)
    .filter(([name, command]) => runs.get(/^make ([A-Za-z0-9_-]+)$/.exec(command.trim())?.[1] as string) === name)
    .map(([name]) => name);
}

/**
 * The targets of sync/app.mk when the Makefile at `root` includes it, read
 * from the installed package as make reads it; none when it does not include
 * it or the package is not installed. `read` returns a file's text or null.
 * Their names and descriptions are the package's, so an app's checks spare them.
 */
export function includedSharedTargets(root: string, read: (file: string) => string | null): Set<string> {
  const makefile = read(path.join(root, 'Makefile')) ?? '';
  if (!makefile.split('\n').some((line) => line.trim() === MAKE_INCLUDE)) return new Set();
  return sharedTargets(read(path.join(root, MAKE_INCLUDE.slice('include '.length))) ?? '');
}

/** The fast gates, in the order check-code runs them. */
const CODE = ['check-types', 'check-lint', 'check-format', 'check-unused', 'check-spell'];
const dashed = (name: string) => name.replaceAll(':', '-');

/**
 * The Makefile block: `check-code`, `check` and `ci` over the gates CI runs for
 * this app, given as `{ checks, unit }`, the package scripts of each profile in
 * contract order. check-code is always there, since sync/app.mk's `test` needs
 * it. A gate sync/app.mk has no target for (a script a caller renamed) gets one
 * here, running its script.
 */
export function makeBlock({ checks, unit }: Gates, shared: ReadonlySet<string> = sharedTargets()): string {
  const code = CODE.filter((target) => checks.some((name) => dashed(name) === target));
  const check = ['check-code', ...checks.map(dashed).filter((target) => !code.includes(target))];
  const own = [...checks, ...unit].filter((name) => !shared.has(dashed(name)));
  return [
    `${START} - the gates CI runs for this app, from the contract and its`,
    '# callers. sync-tooling rewrites these lines on every run.',
    `check-code:${code.map((target) => ` ${target}`).join('')} ## The fast gates CI runs: ${code.map((target) => target.slice('check-'.length)).join(', ') || 'none'}`,
    `check: ${check.join(' ')} ## Every static gate the check workflow runs`,
    `ci: ${['check', ...unit.map(dashed)].join(' ')} ## Everything CI runs except E2E`,
    ...own.flatMap((name) => [`${dashed(name)}: ## The "${name}" script, which CI runs`, `\tpnpm ${name}`]),
    `.PHONY: ${['check-code', 'check', 'ci', ...own.map(dashed)].join(' ')}`,
    END,
  ].join('\n');
}

/**
 * The Makefile as it should be, as `{ text, foreign }`: `text` is null when it
 * already is; `foreign` is true when the app's own Makefile does not include
 * the shared targets, which sync-tooling then leaves to the app. A new Makefile
 * is the starter with the block; one with the include gets the block after it.
 */
export function makefileSynced(text: string | null, block: string): MakefileSynced {
  if (text === null) return { text: `${starter('common/Makefile')}\n${block}\n`, foreign: false };
  const lines = text.split('\n');
  const include = lines.findIndex((line) => line.trim() === MAKE_INCLUDE);
  if (include === -1) return { text: null, foreign: true };
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  const synced =
    start !== -1 && end > start
      ? `${text.slice(0, start)}${block}${text.slice(end + END.length)}`
      : [...lines.slice(0, include + 1), '', block, ...lines.slice(include + 1)].join('\n');
  return { text: synced === text ? null : synced, foreign: false };
}

// --- the hooks -----------------------------------------------------------------

/** The prepare script that installs the git hooks lefthook.yml defines. */
export const PREPARE = 'lefthook install';

/** Whether a prepare script installs the hooks. */
export const installsHooks = (prepare: string | undefined): boolean => prepare?.includes(PREPARE) === true;
