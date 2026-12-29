export declare const SHARED = "blinkbitcoin/shared-workflows";
/**
 * Every `uses:` line in `text` that calls a shared workflow, in file order:
 * `{ line, workflow, ref, comment }`, `comment` being '' when there is none.
 * The value may be bare or in single or double quotes.
 */
export declare function pinsIn(text: any): {
    line: any;
    workflow: string | undefined;
    ref: string | undefined;
    comment: string;
}[];
/**
 * Every call the callers (`[{ name, text }]`) make to shared-workflows, as
 * pinsIn gives them, each with the `file` it is in.
 */
export declare function callerPins(callers: any): any;
/** Whether `ref` is a full commit SHA rather than a tag or branch. */
export declare function isCommit(ref: any): boolean;
/**
 * The one ref the callers (`[{ name, text }]`) call shared-workflows at, as
 * `{ pin, problems }`. Every call must use the same full commit SHA, with its
 * `# vX.Y.Z` beside it, the only place a reader (and Dependabot) sees which
 * release it is. A tag or a branch is refused: it moves on GitHub's side, so CI
 * would run whatever it points at that day while this family's packages stay
 * on their commit (decision app-0024). `pin` is null when `problems` is not
 * empty.
 */
export declare function workflowsPin(callers: any): {
    pin: unknown;
    problems: string[];
};
/**
 * This family's packages among `pkg`'s dependencies: every dependency whose spec
 * points at shared-workflows, as `{ name, field, spec, commit, dir }`. `commit`
 * and `dir` are null when the spec is not the `github:...#<sha>&path:` form. A
 * `link:` spec is a local clone, whatever its path holds (a clone under
 * `~/src/github.com/blinkbitcoin/shared-workflows` names it), so it is
 * linkedDeps' and never one of these.
 */
export declare function sharedDeps(pkg: any): {
    name: string;
    field: string;
    spec: string;
    commit: string | null;
    dir: string | null;
}[];
/** The dependency spec that takes the package in `dir` from shared-workflows at `commit`. */
export declare function specFor(commit: any, dir: any): string;
/**
 * The dependency spec that takes a package from a local shared-workflows clone
 * (`sync-tooling --from`). The path is absolute, so the spec means the same
 * wherever pnpm runs and whatever --root the app was given.
 */
export declare function linkSpec(dir: any): string;
/** This family's packages among `pkg`'s dependencies that are linked to a local directory, as `{ name, field, spec }`. */
export declare function linkedDeps(pkg: any): {
    name: string;
    field: string;
    spec: string;
}[];
/** The tarball pnpm resolves that spec to, as its lockfile writes it. */
export declare function tarballFor(commit: any, dir: any): string;
/**
 * The same package as pnpm writes it when it resolved the spec through git
 * rather than as codeload's tarball: pnpm 12 does that, without a word, when
 * codeload.github.com does not answer its HEAD within five to ten seconds
 * (measured; its fetch timeout does not lengthen it), and keeps the entry on
 * every later install until `pnpm update` resolves the package again.
 */
export declare function gitFor(commit: any, dir: any): string;
/**
 * Whether `lockfile` resolves the package in `dir` at `commit`: an importer's
 * `version:` line naming that tarball, ending there or in the peer suffix pnpm
 * adds when the package has peer dependencies (`...#path:/packages/x(<hash>)`,
 * or the peers themselves, nested, when pnpm does not hash them). Anything else
 * after the tarball, such as a longer path, is another package.
 */
export declare function locksAt(lockfile: any, commit: any, dir: any): boolean;
/**
 * Every way the consumer disagrees with one pin: the workflow calls themselves,
 * then each of this family's packages in package.json and in the lockfile.
 * `lockfile` is the text of pnpm-lock.yaml, or null when there is none.
 */
export declare function pinProblems({ callers, pkg, lockfile }: {
    callers: any;
    lockfile: any;
    pkg: any;
}): string[];
/**
 * The commit `ref` names in `git ls-remote --tags --heads` output, and the
 * release tag (`vX.Y.Z`) on that commit, as `{ commit, version }`; version is
 * null when no release tag is there, and the whole is null when `ref` is no
 * tag or branch of the listing. A full SHA is taken as it is. An annotated
 * tag's peeled line (`^{}`) is its commit.
 */
export declare function refFromRemote(listing: any, ref: any): {
    commit: any;
    version: any;
} | null;
