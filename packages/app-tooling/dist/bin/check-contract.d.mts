#!/usr/bin/env node
/**
 * The contract, as `{ profiles, requirements }`, refused when a requirement is
 * of a kind this version has no check for (`validateContract`).
 */
export declare function readContract(file?: string): any;
/**
 * Everything the checks need from a consumer checkout, read once. Injected as a
 * whole in the tests, so no case needs a temp directory unless it wants one.
 */
export declare function readConsumer(repository: any, io?: {
    read(file: any): string | null;
    exists(file: any): boolean;
    isNonEmptyDir(dir: any): boolean;
    list(dir: any): string[];
    tracked(root: any, dir: any): boolean;
    append(file: any, text: any): void;
}, { nativeStack }?: {
    nativeStack?: string | undefined;
}): {
    fastlaneDirectory: any;
    repository: any;
    workingDirectory: any;
    root: any;
    io: {
        read(file: any): string | null;
        exists(file: any): boolean;
        isNonEmptyDir(dir: any): boolean;
        list(dir: any): string[];
        tracked(root: any, dir: any): boolean;
        append(file: any, text: any): void;
    };
    pkg: any;
    scripts: any;
    deps: any;
    miseTools: {
        file: string;
        tools: Set<unknown>;
    } | {
        file: null;
        tools: Set<unknown>;
    };
    callers: {
        name: string;
        text: string;
    }[];
    uses: Set<unknown>;
    inputs: Map<any, any>;
    stack: {
        stack: string;
        reason: string;
    };
    now: number;
};
/**
 * The literal value the callers pass for one input, or '' when none passes a
 * literal one. An expression is decided at run time and cannot be read here,
 * so it is left out. Two different literals are an error naming each value
 * and the workflows that pass it, then `why`.
 */
export declare function literalInput(inputs: any, input: any, why: any): any;
/**
 * The native-stack input the callers pass, or '' when none passes a literal
 * one, which leaves the stack to the rule. Two different literals are an
 * error: a repository is one stack, and a caller that says otherwise to one
 * workflow would build what the others do not check.
 */
export declare function stackInput(inputs: any): any;
/**
 * The directory holding the Fastfile, the lanes and the store metadata: the
 * fastlane-directory the callers pass (relative to the working directory, its
 * trailing slashes dropped), else `fastlane`, the workflows' default. Two
 * different literals are an error: the lanes the build runs and the ones
 * publish-store.yml runs would be two different Fastfiles.
 */
export declare function fastlaneInput(inputs: any): any;
/**
 * The directory the app lives in, relative to the repository root: the
 * working-directory the callers pass (its trailing slashes dropped), else ''
 * for the root itself, the workflows' default. Two different literals are an
 * error: the gates one workflow runs and the build another makes would be two
 * different apps.
 */
export declare function workingDirectoryInput(inputs: any): any;
/**
 * The real filesystem, as the checks reach it. Exported so the tests can hold
 * each method to its contract against a temporary directory.
 */
export declare const defaultIo: {
    read(file: any): string | null;
    exists(file: any): boolean;
    isNonEmptyDir(dir: any): boolean;
    list(dir: any): string[];
    tracked(root: any, dir: any): boolean;
    append(file: any, text: any): void;
};
/** Tool names in a mise config's `[tools]` table. Empty set when there is none. */
export declare function readMiseTools(root: any, io?: {
    read(file: any): string | null;
    exists(file: any): boolean;
    isNonEmptyDir(dir: any): boolean;
    list(dir: any): string[];
    tracked(root: any, dir: any): boolean;
    append(file: any, text: any): void;
}): {
    file: string;
    tools: Set<unknown>;
} | {
    file: null;
    tools: Set<unknown>;
};
/**
 * The `[tools]` table only. A hand-rolled reader rather than a TOML dependency:
 * this runs before any install, from a package that must stay dependency-free.
 */
export declare function parseMiseTools(text: any): Set<unknown>;
/** The consumer's own workflow files, as `{ name, text }`. */
export declare function readCallers(root: any, io?: {
    read(file: any): string | null;
    exists(file: any): boolean;
    isNonEmptyDir(dir: any): boolean;
    list(dir: any): string[];
    tracked(root: any, dir: any): boolean;
    append(file: any, text: any): void;
}): {
    name: string;
    text: string;
}[];
/**
 * Which reusable workflows this repository actually calls, e.g. `check.yml`.
 * This is what makes the report honest: a repo with no e2e caller must not be
 * told it is missing `.maestro/`.
 */
export declare function callersUse(callers: any): Set<unknown>;
/**
 * Inputs the caller passes, keyed `<workflow>.yml:<input>`.
 *
 * Hand-rolled rather than a YAML parser, for the same reason as the mise reader.
 * It tracks which reusable workflow the current `with:` block belongs to by
 * remembering the most recent `uses:` at a shallower indent, which is the shape
 * every caller in the guide has. A `with:` written as a one-line flow mapping
 * (`with: { lint: false }`) is read too. A `with:` it cannot read at all (a
 * flow mapping over several lines, a nested value) records the workflow's
 * wildcard key, `<workflow>.yml:*`, as an expression: every toggle of that
 * workflow then reads as unknown, which `check()` reports and never blocks.
 * Falling back to the default instead would fail a caller for a gate it may
 * well have switched off - the false failure this parser must never cause.
 */
export declare function callerInputs(callers: any): Map<any, any>;
/** What an unreadable `with:` records: an expression, so every toggle reads as unknown. */
export declare const UNREADABLE_WITH = "${{ with: is written in a form this parser does not read }}";
/**
 * The pairs of a one-line YAML flow mapping (`{ a: 1, b: 'x, y' }`), values
 * unquoted, or null for anything else: no braces, a nested mapping or
 * sequence, an unterminated quote, an item that is not `key: value`.
 */
export declare function flowMapping(text: any): any[][] | null;
/** The reusable workflows' interfaces, as `{ workflows: { 'x.yml': { inputs, secrets, outputs } } }`. */
export declare function readInterfaces(file?: string): any;
/**
 * A `permissions:` value as a grant, `{ all, scopes }`: `all` is the level
 * `read-all` or `write-all` gives every scope (null otherwise), `scopes` maps
 * each scope the value names to its level. `value` is what follows the colon,
 * its comment dropped; `keys` gives the block mapping under it when that is
 * empty. `{}` grants nothing, and so does a one-line flow mapping that names
 * no scope. Anything else (an expression, a nested value) is
 * `{ unreadable: value }`, never guessed at.
 */
export declare function readGrant(value: any, keys: any): {
    all: any;
    scopes: Map<any, any>;
    unreadable?: undefined;
} | {
    all?: undefined;
    scopes?: undefined;
    unreadable: any;
};
/**
 * Every job that calls a shared workflow, from the caller's text:
 * `{ file, job, workflow, with, secrets, permissions, workflowPermissions,
 * reads, unreadable }`. `with` maps each input to its raw YAML value; `secrets`
 * is a Set of names, or null when the job passes `secrets: inherit`;
 * `permissions` is the job's own `permissions:` and `workflowPermissions` the
 * file's top-level one, each a grant (`readGrant`) or null where there is none;
 * `reads` is the outputs of that job the file reads
 * (`needs.<job>.outputs.<name>`).
 *
 * Hand-rolled, like the rest of this file, and conservative in the same way: a
 * `with:` or `secrets:` written inline as a flow mapping is not parsed, and the
 * call is marked `unreadable` so it is skipped rather than failed for inputs it
 * seems not to pass.
 */
export declare function callerCalls(callers: any): any[];
/**
 * What a raw YAML scalar is, as far as an input's type is concerned:
 * `boolean`, `number`, `string`, or `unknown` - an expression decided at run
 * time, or an empty value - which no type check applies to.
 */
export declare function scalarType(raw: any): "boolean" | "number" | "string" | "unknown";
/**
 * Why a call does not fit the interface its workflow declares, one sentence per
 * problem, or none. GitHub checks all of this only when the run starts, on
 * main, after the change merged - and a renamed output is worse: it reads as
 * empty, so a `!= 'false'` gate on it quietly runs every time.
 */
/**
 * What is wrong with an `environment-variables` value as build-env.sh will
 * read it, rendered here before any run: every `${{ toJSON(...) }}` stands for
 * a JSON string and every other `${{ ... }}` for a bare word, so a value that
 * only parses for some variable values fails now rather than on a release. The
 * rules are lib/env-validate.mjs's, the ones build-env.sh applies;
 * `allowLowerCase` is env-json.sh's one difference, for the keys
 * publish-store.yml hands a fastlane lane.
 */
export declare function environmentVariablesProblems(text: any, { allowLowerCase }?: {
    allowLowerCase?: boolean | undefined;
}): any[];
/**
 * The text of an environment-variables value this check can read: a block
 * scalar's, or a quoted literal's. Null for anything else, an expression above
 * all, which only the run can resolve.
 */
export declare function environmentVariablesText(raw: any, block: any): any;
/** The workflows whose environment-variables may hold lower-case keys (scripts/release/env-json.sh). */
export declare const LOWER_CASE_ENVIRONMENT: string[];
export declare function callProblems(call: any, face: any): any[];
/** One failure per problem in any call, or one pass naming how many calls fit. */
export declare function checkCalls(consumer: any, interfaces: any): ({
    req: {
        id: string;
        kind: string;
        label: any;
        neededBy: string;
        fix: string;
        guide: string;
        severity: string;
    };
    level: string;
    reason: any;
    detail?: undefined;
} | {
    reason?: undefined;
    req: {
        id: string;
        kind: string;
        label: any;
        neededBy: string;
        fix: string;
        guide: string;
        severity: string;
    };
    level: string;
    detail: string;
})[];
/**
 * Whether a requirement's gate is switched on, given what the caller passes:
 * `true`, `false`, or `'unknown'` for a toggle wired to an expression.
 *
 * `'unknown'` is its own answer rather than a guess in either direction. This
 * job blocks every other job in check.yml, so treating `${{ vars.X }}` as on
 * would let a repository that legitimately has that gate off be blocked by a
 * requirement it does not have - a false failure on ten jobs, from a value we
 * cannot read. Treating it as off would be the opposite mistake, and silence
 * about a gate that is in fact running. So it is reported, and never blocks:
 * `check()` turns an unknown-toggle finding into a warning whatever the
 * requirement's severity says.
 */
export declare function toggleOn(req: any, inputs: any): any;
/**
 * The requirement as this caller holds it. A toggle whose value names the
 * script (`toggleValue: script-name`, such as test-unit.yml's scripts-script)
 * set to another script makes that script the target; unset, empty or an
 * expression, the requirement is as the contract writes it.
 */
export declare function resolved(req: any, inputs: any): any;
/**
 * The profiles to check: an explicit override, else every profile whose
 * workflows the caller uses (contract.json's `profiles`, the one place that
 * maps a workflow to its profile). A repository that calls none of them is
 * checked against the profiles marked `withoutCaller`.
 */
export declare function activeProfiles(contract: any, uses: any, override: any): Set<unknown>;
/**
 * The presets that exclude the `.workflows` checkout, by the config that
 * extends or calls them: each path an app may name, the current one first.
 * expo/biome is the path app-tooling 0.12 published the Biome preset under,
 * kept as an alias of presets/biome, so an app on it keeps passing while it
 * moves.
 */
export declare const WORKFLOWS_PRESETS: {
    'biome.json': string[];
    'jest.config.ts': string[];
    'oxlint.config.mts': string[];
};
/** One `.workflows` exclusion check, for both kinds that hold a configuration to it. */
declare function ignoresWorkflows(req: any, consumer: any): {
    status: string;
    detail: any;
} | {
    status: string;
    reason: any;
};
/**
 * The iOS platform this commit pins, from versions.json: `runner`, the
 * GitHub-hosted label whose image has the Xcode every iOS job selects, and
 * `xcode`, that Xcode's version.
 */
export declare function readIosPlatform(file?: string): any;
/**
 * A GitHub-hosted macOS image's label, and only a label GitHub hosts:
 * macos-<major> or macos-latest, each with the size suffixes GitHub offers
 * (-large, -xlarge, -intel), and the xcode-<major> family. A label that merely
 * starts with macos- (macos-26-tart, macos-runner) is a self-hosted runner's,
 * whatever its owner chose, and passes.
 */
export declare const HOSTED_MACOS: RegExp;
/**
 * The runner labels a raw `with:` value names: the value itself when it is a
 * literal, and every string literal of an expression otherwise, so the
 * fallback of `${{ vars.X || 'macos-26' }}` is read as well as a bare
 * `macos-26`. A trailing comment and YAML's own quotes are dropped first.
 */
export declare function runnerLabels(raw: any): any[];
/**
 * The labels of a raw `with:` value that name a GitHub-hosted macOS image
 * other than `runner`'s family (`xcode-27`, `xcode-27-xlarge`): an image
 * without the Xcode this commit pins.
 */
export declare function staleHostedLabels(raw: any, runner: any): any[];
/**
 * What each reusable workflow needs the job that calls it to grant, as
 * `{ workflows: { 'x.yml': { always, when } } }`: `always` the scopes GitHub
 * checks before it starts the run, `when` the ones a step needs only when the
 * caller passes an input (`{ input, is: 'true' | 'set', default, grants, why }`).
 * Generated from the workflows and shipped beside contract.json; a missing or
 * malformed table is a broken install, and says so naming the file.
 */
export declare function readCallerPermissions(file?: string): any;
/**
 * The token a job gets when neither it nor its workflow declares
 * `permissions:`: GitHub's default for a new repository (the restricted
 * setting). The repository's own setting decides in fact, and may be wider;
 * this family's rule is to declare permissions, so that nothing rests on it.
 */
export declare const DEFAULT_GRANT: Readonly<{
    all: null;
    scopes: Map<string, string>;
}>;
/** The level a grant gives one scope: what it names, else what read-all or write-all gives, else none. */
export declare function grantedLevel(grant: any, scope: any): any;
/**
 * The grant a calling job runs with, and where it comes from: its own
 * `permissions:`, which replaces the workflow's rather than adding to it; else
 * the workflow's top-level one; else the repository's default.
 */
export declare function effectiveGrant(call: any): {
    grant: any;
    source: string;
};
/**
 * Whether one `when` of the table applies to a call: `true`, `false`, or
 * `'maybe'` when only the run can say - the job passes the input as an
 * expression, or writes its `with:` inline where this does not read it. An
 * input the job leaves out takes the workflow's default.
 */
export declare function whenApplies(need: any, call: any): "maybe" | boolean;
/**
 * Every scope a call's grant falls short of, one sentence each. Per scope the
 * highest level the call surely needs (`always`, and each `when` that applies)
 * is held against the grant first; only when that is met is the highest level
 * it may need (a `when` decided at run time) held against it, as "may need".
 */
export declare function grantProblems(call: any, needs: any): string[];
/**
 * The check for each requirement kind, as `kind -> (req, consumer) => { status,
 * reason }`, where `status` is ok | missing | skip. A new kind is one entry
 * here and its description in contract.json's `$schema-notes`; a row of any
 * other kind fails the run when the contract is read (`validateContract`).
 */
export declare const CHECKERS: Readonly<{
    'package-script': (req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    'package-dep': (req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    'dev-dependency-pins': (req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    file: (req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    'dir-nonempty': (req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    'pinned-tool': (req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    'ignores-workflows': typeof ignoresWorkflows;
    'ignores-workflows-or-narrow': typeof ignoresWorkflows;
    'caller-path': (req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    'hosted-runner': (req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    'caller-permissions': (_req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    'no-copy': (req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    'one-pin': (_req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    'tracked-dir': (req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    'file-mentions': (req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    lane: (req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    'runtime-prereleases': (req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    'make-ci-reaches-ci': (req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    'ci-runs-make-ci': (req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
    'lane-environment': (req: any, consumer: any) => {
        status: string;
        detail: any;
    } | {
        status: string;
        reason: any;
    };
}>;
/**
 * The contract, refused as a whole when any requirement's kind has no check.
 * A typo in a kind, or a kind added to contract.json before its check, would
 * otherwise switch that rule off for every consumer with nothing going red; so
 * the run fails before any rule runs, naming each such requirement.
 */
export declare function validateContract(contract: any): any;
/**
 * `{ status, reason }` for one requirement, from its kind's check. A kind with
 * no check throws the same error `validateContract` does: it is never skipped.
 */
export declare function checkRequirement(req: any, consumer: any): any;
/**
 * The consumer's Makefile as `{ rules, reachable(target) }`: each rule's
 * prerequisites and recipe text, and every target a `make TARGET` reaches by
 * following prerequisites. Parsed, not run - running `make` here would run the
 * gates themselves. `null` when there is no Makefile. Its `include` and
 * `-include` lines are followed to the files that exist, so a gate defined in a
 * shared `.mk` fragment is part of what `make ci` reaches.
 */
export declare function readMakefile(root: any, io?: {
    read(file: any): string | null;
    exists(file: any): boolean;
    isNonEmptyDir(dir: any): boolean;
    list(dir: any): string[];
    tracked(root: any, dir: any): boolean;
    append(file: any, text: any): void;
}): {
    rules: Map<any, any>;
    reachable: (start: any) => Set<unknown>;
} | null;
/**
 * The package scripts CI runs for this caller, from the contract itself: every
 * script requirement of an active profile marked `makeCi` (the check and
 * test-unit workflows) whose toggle is on. `on` holds the toggles known to be on; `maybe` adds
 * the ones wired to an expression, so neither direction of the gate-set check
 * fails on a value it cannot read.
 */
export declare function ciScripts(contract: any, uses: any, inputs: any, profiles: any, stack?: null): {
    on: Set<unknown>;
    maybe: Set<unknown>;
};
/**
 * Every requirement, resolved against one consumer.
 * The options are typed here because TypeScript 7.1 leaves an option without a
 * default out of the declaration it writes for a JavaScript function.
 *
 * @param {any} contract
 * @param {any} consumer
 * @param {{ profiles?: any }} [options]
 */
export declare function check(contract: any, consumer: any, { profiles }?: {}): any;
export declare function formatResult(result: any): string;
/** The consumer guide at the pin consumers call, for a link to one of its sections. */
export declare const GUIDE = "https://github.com/blinkbitcoin/shared-workflows/blob/v0/docs/consumer-guide.md";
/** The stack line every report starts with, so a skipped row's reason is never a surprise. */
export declare const stackLine: ({ stack, reason }: {
    reason: any;
    stack: any;
}) => string;
export declare function summaryTable(results: any, stack?: null): string;
/**
 * The package.json scripts and caller inputs that would clear every failure,
 * after the stack they were judged against: a wrong stack is the one mistake
 * that makes every other line of it wrong.
 */
export declare function skeleton(results: any, stack?: null): string;
export declare function parseArgs(argv: any, cwd?: string): {
    root: string;
    profiles: null;
    json: boolean;
    skeleton: boolean;
    nativeStack: string;
};
/**
 * The whole program, returning its exit code. Everything it touches outside
 * itself arrives through the second argument, so the tests run every path of
 * it in-process; the defaults are the real process. `cwd` is the root checked
 * when there is no `--root`, `contractFile` the contract read, this
 * package's own contract.json unless given, and `callerPermissionsFile` the
 * table of what each workflow needs its caller to grant, this package's own
 * caller-permissions.json unless given.
 * The options are typed here because TypeScript 7.1 leaves an option without a
 * default out of the declaration it writes for a JavaScript function.
 *
 * @param {any} argv
 * @param {{ io?: typeof defaultIo, stdout?: typeof process.stdout, stderr?: typeof process.stderr, env?: NodeJS.ProcessEnv, cwd?: string, contractFile?: any, callerPermissionsFile?: any }} [options]
 */
export declare function main(argv: any, { io, stdout, stderr, env, cwd, contractFile, callerPermissionsFile, }?: {
    cwd?: string | undefined;
    env?: NodeJS.ProcessEnv | undefined;
    io?: {
        read(file: any): string | null;
        exists(file: any): boolean;
        isNonEmptyDir(dir: any): boolean;
        list(dir: any): string[];
        tracked(root: any, dir: any): boolean;
        append(file: any, text: any): void;
    } | undefined;
    stderr?: (NodeJS.WriteStream & {
        fd: 2;
    }) | undefined;
    stdout?: (NodeJS.WriteStream & {
        fd: 1;
    }) | undefined;
}): 0 | 1;
/**
 * Whether the module at `moduleUrl` was run as a program, given the script path
 * node was started with (`process.argv[1]`), rather than imported.
 *
 * `realpathSync`, not `path.resolve` alone: node resolves symlinks when it
 * loads a module, so `import.meta.url` is the real path while `process.argv[1]`
 * is whatever the caller typed. Any symlink anywhere in that path made the two
 * differ, and the comparison then quietly said "imported" - the program
 * produced no output and exited 0. A gate that silently passes is worse than
 * one that fails, and this one runs behind a `bash .workflows/...` path that a
 * consumer is free to make a link.
 */
export declare function isProgram(moduleUrl: any, scriptPath: any): boolean;
export {};
