// One commit of shared-workflows, everywhere a consumer takes something from it.
//
// A consumer calls the reusable workflows pinned to a commit SHA, and takes this
// family's package (app-tooling, and any later one under packages/) as a git
// dependency. Dependabot moves the workflow pins and cannot move a git
// dependency with them, so the two part company on every bump unless something
// checks them together. This module is that check's reading of the consumer:
// the contract's `one-pin` row, `fix-tooling-pin` and `check-lockfile` all use it.
//
// Text, not a YAML parser: the package stays dependency-free, and the version
// comment beside a SHA pin is exactly what a YAML parser would throw away.

export const SHARED = 'blinkbitcoin/shared-workflows';

/** One `uses:` line that calls a shared workflow. */
export interface Pin {
  line: number;
  workflow: string;
  ref: string;
  comment: string;
}

/** A workflow file of the consumer. */
export interface Caller {
  name: string;
  text: string;
}

/** A Pin with the file it is in. */
export interface CallerPin extends Pin {
  file: string;
}

/** The one ref every call uses, or why there is none. */
export interface WorkflowsPin {
  pin: string | null;
  problems: string[];
}

/** The dependency tables of a consumer's package.json. */
export interface Manifest {
  dependencies?: Record<string, unknown>;
  devDependencies?: Record<string, unknown>;
}

export type DependencyField = keyof Manifest;

/** One of this family's packages as a consumer's package.json takes it. */
export interface FamilyDependency {
  name: string;
  field: DependencyField;
  spec: string;
}

/** A FamilyDependency whose spec points at shared-workflows, with what it pins. */
export interface SharedDependency extends FamilyDependency {
  commit: string | null;
  dir: string | null;
}

// GitHub Actions takes the value bare, "double-quoted" or 'single-quoted'; the
// quote, when there is one, closes right after the ref, before any comment.
const USES_LINE =
  /^\s*uses:\s*(["']?)blinkbitcoin\/shared-workflows\/\.github\/workflows\/([\w.-]+)@([^\s"']+)\1(?:\s+#\s*(.*\S))?\s*$/;

/**
 * Every `uses:` line in `text` that calls a shared workflow, in file order:
 * `{ line, workflow, ref, comment }`, `comment` being '' when there is none.
 * The value may be bare or in single or double quotes.
 */
export function pinsIn(text: string): Pin[] {
  const pins: Pin[] = [];
  for (const [index, line] of text.split('\n').entries()) {
    const match = USES_LINE.exec(line);
    if (match) {
      const [, , workflow, ref, comment = ''] = match as string[] as [string, string, string, string, string?];
      pins.push({ line: index + 1, workflow, ref, comment });
    }
  }
  return pins;
}

/**
 * Every call the callers (`[{ name, text }]`) make to shared-workflows, as
 * pinsIn gives them, each with the `file` it is in.
 */
export function callerPins(callers: Caller[]): CallerPin[] {
  return callers.flatMap(({ name, text }) => pinsIn(text).map((pin) => ({ ...pin, file: name })));
}

/** Whether `ref` is a full commit SHA rather than a tag or branch. */
export function isCommit(ref: string): boolean {
  return /^[0-9a-f]{40}$/.test(ref);
}

/**
 * The one ref the callers (`[{ name, text }]`) call shared-workflows at, as
 * `{ pin, problems }`. Every call must use the same full commit SHA, with its
 * `# vX.Y.Z` beside it, the only place a reader (and Dependabot) sees which
 * release it is. A tag or a branch is refused: it moves on GitHub's side, so CI
 * would run whatever it points at that day while this family's packages stay
 * on their commit (decision app-0024). `pin` is null when `problems` is not
 * empty.
 */
export function workflowsPin(callers: Caller[]): WorkflowsPin {
  const pins = callerPins(callers);
  if (pins.length === 0) return { pin: null, problems: ['no workflow calls shared-workflows'] };
  // Each ref that is not a full SHA is named once, with every call on it: an
  // app wholly on @v0 gets one line, not one per call.
  const notCommits = new Map<string, string[]>();
  const unlabelled: string[] = [];
  for (const pin of pins) {
    const at = `${pin.file}:${pin.line}`;
    if (!isCommit(pin.ref)) notCommits.set(pin.ref, [...(notCommits.get(pin.ref) ?? []), at]);
    else if (!/^v\d+\.\d+\.\d+$/.test(pin.comment)) unlabelled.push(`${at} has no "# vX.Y.Z" beside its pin`);
  }
  const problems = [...notCommits].map(
    ([ref, calls]) =>
      `${calls.join(', ')} ${calls.length === 1 ? 'pins' : 'pin'} shared-workflows at ${ref}, which is not a full commit SHA: pin the full commit SHA of a release, with its # vX.Y.Z beside it`,
  );
  problems.push(...unlabelled);
  const refs = [...new Set(pins.map((pin) => pin.ref))];
  if (refs.length > 1) {
    problems.push(`the calls pin ${refs.length} refs (${refs.join(', ')}): CI would test one and CD run another`);
  }
  return { pin: problems.length === 0 ? (refs[0] as string) : null, problems };
}

const SPEC = /^github:blinkbitcoin\/shared-workflows#([^&]+)&path:(\/packages\/[\w.-]+)$/;

/**
 * This family's packages among `pkg`'s dependencies: every dependency whose spec
 * points at shared-workflows, as `{ name, field, spec, commit, dir }`. `commit`
 * and `dir` are null when the spec is not the `github:...#<sha>&path:` form. A
 * `link:` spec is a local clone, whatever its path holds (a clone under
 * `~/src/github.com/blinkbitcoin/shared-workflows` names it), so it is
 * linkedDeps' and never one of these.
 */
export function sharedDeps(pkg: Manifest | null | undefined): SharedDependency[] {
  const found: SharedDependency[] = [];
  for (const field of ['dependencies', 'devDependencies'] as const) {
    for (const [name, spec] of Object.entries(pkg?.[field] ?? {})) {
      if (typeof spec !== 'string' || !spec.includes(SHARED) || spec.startsWith('link:')) continue;
      const match = SPEC.exec(spec);
      found.push({ name, field, spec, commit: match?.[1] ?? null, dir: match?.[2] ?? null });
    }
  }
  return found;
}

/** The dependency spec that takes the package in `dir` from shared-workflows at `commit`. */
export function specFor(commit: string, dir: string): string {
  return `github:${SHARED}#${commit}&path:${dir}`;
}

/**
 * The dependency spec that takes a package from a local shared-workflows clone
 * (`sync-tooling --from`). The path is absolute, so the spec means the same
 * wherever pnpm runs and whatever --root the app was given.
 */
export function linkSpec(dir: string): string {
  return `link:${dir}`;
}

/** This family's packages among `pkg`'s dependencies that are linked to a local directory, as `{ name, field, spec }`. */
export function linkedDeps(pkg: Manifest | null | undefined): FamilyDependency[] {
  const found: FamilyDependency[] = [];
  for (const field of ['dependencies', 'devDependencies'] as const) {
    for (const [name, spec] of Object.entries(pkg?.[field] ?? {})) {
      if (name.startsWith('@blinkbitcoin/') && typeof spec === 'string' && spec.startsWith('link:'))
        found.push({ name, field, spec });
    }
  }
  return found;
}

/** The tarball pnpm resolves that spec to, as its lockfile writes it. */
export function tarballFor(commit: string, dir: string): string {
  return `https://codeload.github.com/${SHARED}/tar.gz/${commit}#path:${dir}`;
}

/**
 * The same package as pnpm writes it when it resolved the spec through git
 * rather than as codeload's tarball: pnpm 12 does that, without a word, when
 * codeload.github.com does not answer its HEAD within five to ten seconds
 * (measured; its fetch timeout does not lengthen it), and keeps the entry on
 * every later install until `pnpm update` resolves the package again.
 */
export function gitFor(commit: string, dir: string): string {
  return `git+https://github.com/${SHARED}.git#${commit}&path:${dir}`;
}

/**
 * Whether `suffix` is the peer suffix pnpm writes after a package's version:
 * nothing, or parenthesised groups that may nest, such as a hash
 * (`(<hash>)`) or the peers themselves
 * (`(eslint@8.57.1(supports-color@8.1.1))(typescript@5.9.3)`). Each round
 * folds the innermost groups into a NUL placeholder until only placeholders
 * remain; an empty group, whitespace or anything outside a group is refused.
 */
function isPeerSuffix(suffix: string): boolean {
  let rest = suffix;
  for (let previous: string | undefined; previous !== rest; ) {
    previous = rest;
    rest = rest.replace(/\([^()\s]+\)/g, '\0');
  }
  return /^\0*$/.test(rest);
}

/**
 * Whether `lockfile` resolves the package in `dir` at `commit`: an importer's
 * `version:` line naming that tarball, ending there or in the peer suffix pnpm
 * adds when the package has peer dependencies (`...#path:/packages/x(<hash>)`,
 * or the peers themselves, nested, when pnpm does not hash them). Anything else
 * after the tarball, such as a longer path, is another package.
 */
export function locksAt(lockfile: string, commit: string, dir: string): boolean {
  return locksVersion(lockfile, tarballFor(commit, dir));
}

/** Whether an importer's `version:` line in `lockfile` is `version`, alone or with a peer suffix. */
function locksVersion(lockfile: string, version: string): boolean {
  const escaped = version.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const lines = lockfile.matchAll(new RegExp(`version: ${escaped}(\\S*)\n`, 'g'));
  return [...lines].some((line) => isPeerSuffix(line[1] as string));
}

/**
 * Every way the consumer disagrees with one pin: the workflow calls themselves,
 * then each of this family's packages in package.json and in the lockfile.
 * `lockfile` is the text of pnpm-lock.yaml, or null when there is none.
 */
export function pinProblems({
  callers,
  pkg,
  lockfile,
}: {
  callers: Caller[];
  pkg: Manifest | null | undefined;
  lockfile: string | null;
}): string[] {
  // A link points at one laptop's clone: it installs nowhere else, so it is a
  // problem whatever the workflows pin.
  const linked = linkedDeps(pkg).map(
    (dep) =>
      `package.json takes ${dep.name} as ${dep.spec}, a local clone that exists on one machine only: run \`pnpm exec sync-tooling\` without --from to pin a shared-workflows commit`,
  );
  const { pin, problems: pinned } = workflowsPin(callers);
  const problems = [...linked, ...pinned];
  if (pin === null) return problems;
  for (const dep of sharedDeps(pkg)) {
    if (dep.dir === null) {
      problems.push(`package.json takes ${dep.name} as ${dep.spec}, not github:${SHARED}#<sha>&path:/packages/<name>`);
      continue;
    }
    if (dep.commit !== pin) {
      problems.push(
        `package.json takes ${dep.name} at ${dep.commit}, but the workflows pin ${pin}: run \`pnpm exec fix-tooling-pin\``,
      );
      continue;
    }
    if (lockfile === null || locksAt(lockfile, pin, dep.dir)) continue;
    problems.push(
      locksVersion(lockfile, gitFor(pin, dep.dir))
        ? `pnpm-lock.yaml takes ${dep.name} at ${pin} through git (git+https://github.com/${SHARED}.git), not as codeload's tarball: pnpm does that when codeload.github.com does not answer its check in time, and keeps it on every later install, fix-tooling-pin's included; run \`pnpm update ${dep.name}\` to take the tarball again`
        : `pnpm-lock.yaml does not resolve ${dep.name} at ${pin}: run \`pnpm exec fix-tooling-pin\``,
    );
  }
  return problems;
}

/**
 * The commit `ref` names in `git ls-remote --tags --heads` output, and the
 * release tag (`vX.Y.Z`) on that commit, as `{ commit, version }`; version is
 * null when no release tag is there, and the whole is null when `ref` is no
 * tag or branch of the listing. A full SHA is taken as it is. An annotated
 * tag's peeled line (`^{}`) is its commit.
 */
export function refFromRemote(listing: string, ref: string): { commit: string; version: string | null } | null {
  const refs = new Map<string, string>();
  for (const line of listing.split('\n')) {
    const [sha, name] = line.split('\t') as [string, string?];
    if (!name) continue;
    if (name.endsWith('^{}')) refs.set(name.slice(0, -3), sha);
    else if (!refs.has(name)) refs.set(name, sha);
  }
  const commit = isCommit(ref) ? ref : (refs.get(`refs/tags/${ref}`) ?? refs.get(`refs/heads/${ref}`) ?? null);
  if (commit === null) return null;
  const versions = [...refs]
    .filter(([name, sha]) => sha === commit && /^refs\/tags\/v\d+\.\d+\.\d+$/.test(name))
    .map(([name]) => name.slice('refs/tags/'.length))
    .toSorted((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  return { commit, version: versions[0] ?? null };
}
