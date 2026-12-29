export declare const SHARED = "blinkbitcoin/shared-workflows";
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
/**
 * Every `uses:` line in `text` that calls a shared workflow, in file order:
 * `{ line, workflow, ref, comment }`, `comment` being '' when there is none.
 * The value may be bare or in single or double quotes.
 */
export declare function pinsIn(text: string): Pin[];
/**
 * Every call the callers (`[{ name, text }]`) make to shared-workflows, as
 * pinsIn gives them, each with the `file` it is in.
 */
export declare function callerPins(callers: Caller[]): CallerPin[];
/** Whether `ref` is a full commit SHA rather than a tag or branch. */
export declare function isCommit(ref: string): boolean;
/**
 * The one ref the callers (`[{ name, text }]`) call shared-workflows at, as
 * `{ pin, problems }`. Every call must use the same full commit SHA, with its
 * `# vX.Y.Z` beside it, the only place a reader (and Dependabot) sees which
 * release it is. A tag or a branch is refused: it moves on GitHub's side, so CI
 * would run whatever it points at that day while this family's packages stay
 * on their commit (decision app-0024). `pin` is null when `problems` is not
 * empty.
 */
export declare function workflowsPin(callers: Caller[]): WorkflowsPin;
/**
 * This family's packages among `pkg`'s dependencies: every dependency whose spec
 * points at shared-workflows, as `{ name, field, spec, commit, dir }`. `commit`
 * and `dir` are null when the spec is not the `github:...#<sha>&path:` form. A
 * `link:` spec is a local clone, whatever its path holds (a clone under
 * `~/src/github.com/blinkbitcoin/shared-workflows` names it), so it is
 * linkedDeps' and never one of these.
 */
export declare function sharedDeps(pkg: Manifest | null | undefined): SharedDependency[];
/** The dependency spec that takes the package in `dir` from shared-workflows at `commit`. */
export declare function specFor(commit: string, dir: string): string;
/**
 * The dependency spec that takes a package from a local shared-workflows clone
 * (`sync-tooling --from`). The path is absolute, so the spec means the same
 * wherever pnpm runs and whatever --root the app was given.
 */
export declare function linkSpec(dir: string): string;
/** This family's packages among `pkg`'s dependencies that are linked to a local directory, as `{ name, field, spec }`. */
export declare function linkedDeps(pkg: Manifest | null | undefined): FamilyDependency[];
/** The tarball pnpm resolves that spec to, as its lockfile writes it. */
export declare function tarballFor(commit: string, dir: string): string;
/**
 * The same package as pnpm writes it when it resolved the spec through git
 * rather than as codeload's tarball: pnpm 12 does that, without a word, when
 * codeload.github.com does not answer its HEAD within five to ten seconds
 * (measured; its fetch timeout does not lengthen it), and keeps the entry on
 * every later install until `pnpm update` resolves the package again.
 */
export declare function gitFor(commit: string, dir: string): string;
/**
 * Whether `lockfile` resolves the package in `dir` at `commit`: an importer's
 * `version:` line naming that tarball, ending there or in the peer suffix pnpm
 * adds when the package has peer dependencies (`...#path:/packages/x(<hash>)`,
 * or the peers themselves, nested, when pnpm does not hash them). Anything else
 * after the tarball, such as a longer path, is another package.
 */
export declare function locksAt(lockfile: string, commit: string, dir: string): boolean;
/**
 * Every way the consumer disagrees with one pin: the workflow calls themselves,
 * then each of this family's packages in package.json and in the lockfile.
 * `lockfile` is the text of pnpm-lock.yaml, or null when there is none.
 */
export declare function pinProblems({ callers, pkg, lockfile, }: {
    callers: Caller[];
    pkg: Manifest | null | undefined;
    lockfile: string | null;
}): string[];
/**
 * The commit `ref` names in `git ls-remote --tags --heads` output, and the
 * release tag (`vX.Y.Z`) on that commit, as `{ commit, version }`; version is
 * null when no release tag is there, and the whole is null when `ref` is no
 * tag or branch of the listing. A full SHA is taken as it is. An annotated
 * tag's peeled line (`^{}`) is its commit.
 */
export declare function refFromRemote(listing: string, ref: string): {
    commit: string;
    version: string | null;
} | null;
