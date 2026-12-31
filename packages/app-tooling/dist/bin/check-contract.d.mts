#!/usr/bin/env node
import { type NativeStack, type Stack } from '../lib/native-stack.mts';
import type { IosPlatform } from '../lib/platforms.mts';
/** Every profile there is (contract.schema.json's `profileName`). */
export type ProfileName = 'checks' | 'unit' | 'e2e' | 'stories' | 'web' | 'badges' | 'code-scanning' | 'security' | 'release';
/** One profile of contract.json: the reusable workflows that switch it on, and how it applies. */
export interface ContractProfile {
    workflows: string[];
    withoutCaller?: true;
    makeCi?: true;
    title?: string;
}
/** What every requirement has, whatever its kind. */
interface RequirementFields {
    id: string;
    label?: string;
    profile: ProfileName;
    stack?: Stack;
    workflow?: string[];
    neededBy: string;
    /** The workflow input that switches the row, as `workflow.yml:input`, or null for one that is always on. */
    toggle: string | null;
    toggleValue?: 'script-name';
    defaultOn: boolean;
    severity: 'required' | 'degrades' | 'optional';
    fix: string;
    guide: string;
}
/** What each kind checks for, and the fields only that kind has. */
interface KindFields {
    'package-script': {
        target: string;
    };
    'package-dep': {
        target: string;
    };
    'dev-dependency-pins': {
        target: string;
    };
    file: {
        target: string[];
    };
    'dir-nonempty': {
        target: string;
    };
    'pinned-tool': {
        target: string[];
    };
    'ignores-workflows': {
        target: string;
    };
    'ignores-workflows-or-narrow': {
        target: string;
    };
    'caller-path': {
        target: string[];
    };
    'hosted-runner': {
        target: string;
    };
    'caller-permissions': {
        target: null;
    };
    'no-copy': {
        target: string[];
    };
    'one-pin': {
        target: null;
    };
    'tracked-dir': {
        target: string;
    };
    'file-mentions': {
        target: string[];
        files: string[];
    };
    lane: {
        target: string[];
    };
    'runtime-prereleases': {
        target: string;
    };
    'make-ci-reaches-ci': {
        target: string;
    };
    'ci-runs-make-ci': {
        target: string;
    };
    'lane-environment': {
        target: string[];
        prefix: string;
    };
}
/** How a requirement is checked: one entry of `CHECKERS` per kind. */
export type RequirementKind = keyof KindFields;
/** A requirement of one kind, or of any of a union of kinds. */
export type RequirementOf<Kind extends RequirementKind> = {
    [K in Kind]: RequirementFields & {
        kind: K;
    } & KindFields[K];
}[Kind];
/** One requirement of contract.json, told apart by its `kind`. */
export type Requirement = RequirementOf<RequirementKind>;
/** contract.json, as contract.schema.json describes it. */
export interface Contract {
    '$schema-notes'?: Record<string, string>;
    profiles: Record<ProfileName, ContractProfile>;
    requirements: Requirement[];
}
/** The filesystem and git, as the checks reach a consumer. */
export interface ConsumerIo {
    /** The text of a file, or null when it cannot be read. */
    read(file: string): string | null;
    exists(file: string): boolean;
    isNonEmptyDir(dir: string): boolean;
    /** The names in a directory, none when it cannot be read. */
    list(dir: string): string[];
    /** Whether git tracks anything under `dir`. */
    tracked(root: string, dir: string): boolean;
    /** Adds to a file: the job summary, when the run has one. */
    append?(file: string, text: string): void;
}
/** What is read of a consumer's package.json; every other field is there, unread. */
export interface PackageJson {
    name?: string;
    packageManager?: string;
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    [field: string]: unknown;
}
/** One of the consumer's own workflow files. */
export interface Caller {
    name: string;
    text: string;
}
/** A workflow of the consumer's by its text alone: which file it is does not matter. */
export type CallerText = Pick<Caller, 'text'> & Partial<Caller>;
/** The inputs the callers pass, keyed `<workflow>.yml:<input>`. */
export type CallerInputs = Map<string, string>;
/** The mise config a consumer has, or a null `file`, and the tools it pins. */
export interface MiseTools {
    file: string | null;
    tools: Set<string>;
}
/** The scripts CI runs: `on` surely, `maybe` also those behind a toggle only the run can read. */
export interface CiScripts {
    on: Set<string>;
    maybe: Set<string>;
}
/** Everything the checks need from a consumer checkout, as `readConsumer` returns it. */
export interface Consumer {
    fastlaneDirectory: string;
    repository: string;
    workingDirectory: string;
    root: string;
    io: ConsumerIo;
    pkg: PackageJson | null;
    scripts: Record<string, string>;
    deps: Record<string, string>;
    miseTools: MiseTools;
    callers: Caller[];
    uses: Set<string>;
    inputs: CallerInputs;
    stack: NativeStack;
    now: number;
    /** The active profiles and the scripts CI runs: `check` records both (`CheckedConsumer`). */
    profiles?: Set<string>;
    ciScripts?: CiScripts;
    /** Read from this package unless given. */
    iosPlatform?: Pick<IosPlatform, 'runner' | 'xcode'>;
    callerPermissions?: CallerPermissions;
    callerPermissionsFile?: string;
}
/** A consumer `check` has run on: it now holds the active profiles and the scripts CI runs. */
export type CheckedConsumer = Consumer & Required<Pick<Consumer, 'profiles' | 'ciScripts'>>;
/** The interface one reusable workflow declares. */
export interface WorkflowInterface {
    inputs: Record<string, {
        type: string;
        required: boolean;
    }>;
    secrets: Record<string, {
        required: boolean;
    }>;
    outputs: string[];
}
/** interfaces.json: every reusable workflow's interface, by its file name. */
export interface Interfaces {
    workflows: Record<string, WorkflowInterface>;
}
/** A `permissions:` value that could be read: a level for every scope, or a level each. */
export interface ReadableGrant {
    all: string | null;
    scopes: Map<string, string>;
    unreadable?: undefined;
}
/** A `permissions:` value, or the text of one written in a form that is not read. */
export type Grant = ReadableGrant | {
    unreadable: string;
};
/** One job of a consumer's workflow that calls a reusable workflow (`callerCalls`). */
export interface CallerCall {
    file: string;
    job: string;
    workflow: string;
    /** Each input the job passes, by its raw YAML value. */
    with: Map<string, string>;
    /** The text of each input written as a block scalar. */
    blocks: Map<string, string>;
    /** The secrets the job passes, or null for `secrets: inherit`. */
    secrets: Set<string> | null;
    permissions: Grant | null;
    workflowPermissions: Grant | null;
    /** The outputs of this job the rest of its file reads. */
    reads: Set<string>;
    /** Whether its `with:` or `secrets:` is written in a form that is not read. */
    unreadable: boolean;
}
/** What a workflow needs granted only when the caller passes one input. */
export interface ConditionalNeed {
    input: string;
    is: 'true' | 'set';
    default: string | number | boolean | null;
    grants: Record<string, string>;
    why: string;
}
/** What one reusable workflow needs the job that calls it to grant. */
export interface WorkflowNeeds {
    always?: Record<string, string>;
    when?: ConditionalNeed[];
}
/** caller-permissions.json: each reusable workflow's needs, by its file name. */
export interface CallerPermissions {
    workflows: Record<string, WorkflowNeeds>;
}
/** What one requirement's check found. */
export type CheckResult = {
    status: 'ok';
    detail?: string | undefined;
    reason?: undefined;
} | {
    status: 'missing' | 'skip';
    reason: string;
    detail?: undefined;
};
/** The call rule, shaped like a requirement but held to no profile, toggle or target. */
export interface CallRule {
    id: string;
    kind: 'call-interface';
    label: string;
    neededBy: string;
    fix: string;
    guide: string;
    severity: 'required';
    target?: undefined;
    toggle?: undefined;
    toggleValue?: undefined;
    defaultOn?: undefined;
}
interface OkFinding<Rule> {
    req: Rule;
    level: 'ok';
    detail?: string | undefined;
    reason?: undefined;
}
interface ReasonedFinding<Rule, Level> {
    req: Rule;
    level: Level;
    reason: string;
    detail?: undefined;
}
/** One line of the report: a requirement or the call rule, how it stands, and why. */
export type Finding<Rule = Requirement | CallRule> = OkFinding<Rule> | ReasonedFinding<Rule, 'skip'> | ReasonedFinding<Rule, 'warn'> | ReasonedFinding<Rule, 'fail'>;
/**
 * The contract, as `{ profiles, requirements }`, refused when a requirement is
 * of a kind this version has no check for (`validateContract`).
 */
export declare function readContract(file?: string): Contract;
/**
 * Everything the checks need from a consumer checkout, read once. Injected as a
 * whole in the tests, so no case needs a temp directory unless it wants one.
 */
export declare function readConsumer(repository: string, io?: ConsumerIo, { nativeStack }?: {
    nativeStack?: string;
}): Consumer;
/**
 * The literal value the callers pass for one input, or '' when none passes a
 * literal one. An expression is decided at run time and cannot be read here,
 * so it is left out. Two different literals are an error naming each value
 * and the workflows that pass it, then `why`.
 */
export declare function literalInput(inputs: CallerInputs, input: string, why: string): string;
/**
 * The native-stack input the callers pass, or '' when none passes a literal
 * one, which leaves the stack to the rule. Two different literals are an
 * error: a repository is one stack, and a caller that says otherwise to one
 * workflow would build what the others do not check.
 */
export declare function stackInput(inputs: CallerInputs): string;
/**
 * The directory holding the Fastfile, the lanes and the store metadata: the
 * fastlane-directory the callers pass (relative to the working directory, its
 * trailing slashes dropped), else `fastlane`, the workflows' default. Two
 * different literals are an error: the lanes the build runs and the ones
 * publish-store.yml runs would be two different Fastfiles.
 */
export declare function fastlaneInput(inputs: CallerInputs): string;
/**
 * The directory the app lives in, relative to the repository root: the
 * working-directory the callers pass (its trailing slashes dropped), else ''
 * for the root itself, the workflows' default. Two different literals are an
 * error: the gates one workflow runs and the build another makes would be two
 * different apps.
 */
export declare function workingDirectoryInput(inputs: CallerInputs): string;
/**
 * The real filesystem, as the checks reach it. Exported so the tests can hold
 * each method to its contract against a temporary directory.
 */
export declare const defaultIo: {
    read(file: string): string | null;
    exists(file: string): boolean;
    isNonEmptyDir(dir: string): boolean;
    list(dir: string): string[];
    tracked(root: string, dir: string): boolean;
    append(file: string, text: string): void;
};
/** Tool names in a mise config's `[tools]` table. Empty set when there is none. */
export declare function readMiseTools(root: string, io?: ConsumerIo): MiseTools;
/**
 * The `[tools]` table only. A hand-rolled reader rather than a TOML dependency:
 * this runs before any install, from a package that must stay dependency-free.
 */
export declare function parseMiseTools(text: string): Set<string>;
/** The consumer's own workflow files, as `{ name, text }`. */
export declare function readCallers(root: string, io?: ConsumerIo): Caller[];
/**
 * Which reusable workflows this repository actually calls, e.g. `check.yml`.
 * This is what makes the report honest: a repo with no e2e caller must not be
 * told it is missing `.maestro/`.
 */
export declare function callersUse(callers: CallerText[]): Set<string>;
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
export declare function callerInputs(callers: CallerText[]): CallerInputs;
/** What an unreadable `with:` records: an expression, so every toggle reads as unknown. */
export declare const UNREADABLE_WITH = "${{ with: is written in a form this parser does not read }}";
/**
 * The pairs of a one-line YAML flow mapping (`{ a: 1, b: 'x, y' }`), values
 * unquoted, or null for anything else: no braces, a nested mapping or
 * sequence, an unterminated quote, an item that is not `key: value`.
 */
export declare function flowMapping(text: string): [string, string][] | null;
/** The reusable workflows' interfaces, as `{ workflows: { 'x.yml': { inputs, secrets, outputs } } }`. */
export declare function readInterfaces(file?: string): Interfaces;
/**
 * A `permissions:` value as a grant, `{ all, scopes }`: `all` is the level
 * `read-all` or `write-all` gives every scope (null otherwise), `scopes` maps
 * each scope the value names to its level. `value` is what follows the colon,
 * its comment dropped; `keys` gives the block mapping under it when that is
 * empty. `{}` grants nothing, and so does a one-line flow mapping that names
 * no scope. Anything else (an expression, a nested value) is
 * `{ unreadable: value }`, never guessed at.
 */
export declare function readGrant(value: string, keys: () => Map<string, string>): Grant;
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
export declare function callerCalls(callers: Caller[]): CallerCall[];
/**
 * What a raw YAML scalar is, as far as an input's type is concerned:
 * `boolean`, `number`, `string`, or `unknown` - an expression decided at run
 * time, or an empty value - which no type check applies to.
 */
export declare function scalarType(raw: string): 'boolean' | 'number' | 'string' | 'unknown';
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
 * rules are lib/env-validate.mts's, the ones build-env.sh applies;
 * `allowLowerCase` is env-json.sh's one difference, for the keys
 * publish-store.yml hands a fastlane lane.
 */
export declare function environmentVariablesProblems(text: string, { allowLowerCase }?: {
    allowLowerCase?: boolean;
}): string[];
/**
 * The text of an environment-variables value this check can read: a block
 * scalar's, or a quoted literal's. Null for anything else, an expression above
 * all, which only the run can resolve.
 */
export declare function environmentVariablesText(raw: string, block?: string): string | null;
/** The workflows whose environment-variables may hold lower-case keys (scripts/release/env-json.sh). */
export declare const LOWER_CASE_ENVIRONMENT: string[];
export declare function callProblems(call: Pick<CallerCall, 'workflow' | 'with' | 'secrets' | 'reads'> & Partial<Pick<CallerCall, 'blocks'>>, face: WorkflowInterface | undefined): string[];
/** One failure per problem in any call, or one pass naming how many calls fit. */
export declare function checkCalls(consumer: Pick<Consumer, 'callers'>, interfaces: Interfaces): Finding<CallRule>[];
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
export declare function toggleOn(req: Pick<Requirement, 'toggle' | 'toggleValue' | 'defaultOn'>, inputs: CallerInputs): boolean | 'unknown';
/**
 * The requirement as this caller holds it. A toggle whose value names the
 * script (`toggleValue: script-name`, such as test-unit.yml's scripts-script)
 * set to another script makes that script the target; unset, empty or an
 * expression, the requirement is as the contract writes it.
 */
export declare function resolved<Rule extends Requirement>(req: Rule, inputs: CallerInputs): Rule;
/**
 * The profiles to check: an explicit override, else every profile whose
 * workflows the caller uses (contract.json's `profiles`, the one place that
 * maps a workflow to its profile). A repository that calls none of them is
 * checked against the profiles marked `withoutCaller`.
 */
export declare function activeProfiles(contract: Pick<Contract, 'profiles'>, uses: Set<string>, override?: string[] | null): Set<string>;
/**
 * The presets that exclude the `.workflows` checkout, by the config that
 * extends or calls them: each path an app may name, the current one first.
 * expo/biome is the path app-tooling 0.12 published the Biome preset under,
 * kept as an alias of presets/biome, so an app on it keeps passing while it
 * moves.
 */
export declare const WORKFLOWS_PRESETS: Record<string, string[]>;
/**
 * The iOS platform this commit pins, from versions.json: `runner`, the
 * GitHub-hosted label whose image has the Xcode every iOS job selects, and
 * `xcode`, that Xcode's version.
 */
export declare function readIosPlatform(file?: string): IosPlatform;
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
export declare function runnerLabels(raw: string): string[];
/**
 * The labels of a raw `with:` value that name a GitHub-hosted macOS image
 * other than `runner`'s family (`xcode-27`, `xcode-27-xlarge`): an image
 * without the Xcode this commit pins.
 */
export declare function staleHostedLabels(raw: string, runner: string): string[];
/**
 * What each reusable workflow needs the job that calls it to grant, as
 * `{ workflows: { 'x.yml': { always, when } } }`: `always` the scopes GitHub
 * checks before it starts the run, `when` the ones a step needs only when the
 * caller passes an input (`{ input, is: 'true' | 'set', default, grants, why }`).
 * Generated from the workflows and shipped beside contract.json; a missing or
 * malformed table is a broken install, and says so naming the file.
 */
export declare function readCallerPermissions(file?: string): CallerPermissions;
/**
 * The token a job gets when neither it nor its workflow declares
 * `permissions:`: GitHub's default for a new repository (the restricted
 * setting). The repository's own setting decides in fact, and may be wider;
 * this family's rule is to declare permissions, so that nothing rests on it.
 */
export declare const DEFAULT_GRANT: Readonly<ReadableGrant>;
/** The level a grant gives one scope: what it names, else what read-all or write-all gives, else none. */
export declare function grantedLevel(grant: ReadableGrant, scope: string): string;
/**
 * The grant a calling job runs with, and where it comes from: its own
 * `permissions:`, which replaces the workflow's rather than adding to it; else
 * the workflow's top-level one; else the repository's default.
 */
export declare function effectiveGrant(call: Pick<CallerCall, 'permissions' | 'workflowPermissions'>): {
    grant: Grant;
    source: string;
};
/**
 * Whether one `when` of the table applies to a call: `true`, `false`, or
 * `'maybe'` when only the run can say - the job passes the input as an
 * expression, or writes its `with:` inline where this does not read it. An
 * input the job leaves out takes the workflow's default.
 */
export declare function whenApplies(need: Pick<ConditionalNeed, 'input' | 'is' | 'default'>, call: Pick<CallerCall, 'with' | 'unreadable'>): boolean | 'maybe';
/**
 * Every scope a call's grant falls short of, one sentence each. Per scope the
 * highest level the call surely needs (`always`, and each `when` that applies)
 * is held against the grant first; only when that is met is the highest level
 * it may need (a `when` decided at run time) held against it, as "may need".
 */
export declare function grantProblems(call: CallerCall, needs: WorkflowNeeds): string[];
/** One check per kind, each given a requirement of its own kind. */
type Checkers = {
    [K in RequirementKind]: (req: RequirementOf<K>, consumer: Consumer) => CheckResult;
};
/**
 * The check for each requirement kind, as `kind -> (req, consumer) => { status,
 * reason }`, where `status` is ok | missing | skip. A new kind is one entry
 * here and its description in contract.json's `$schema-notes`; a row of any
 * other kind fails the run when the contract is read (`validateContract`).
 */
export declare const CHECKERS: Readonly<Checkers>;
/**
 * The contract, refused as a whole when any requirement's kind has no check.
 * A typo in a kind, or a kind added to contract.json before its check, would
 * otherwise switch that rule off for every consumer with nothing going red; so
 * the run fails before any rule runs, naming each such requirement.
 */
export declare function validateContract(contract: Contract): Contract;
/**
 * `{ status, reason }` for one requirement, from its kind's check. A kind with
 * no check throws the same error `validateContract` does: it is never skipped.
 */
export declare function checkRequirement(req: Requirement, consumer: Consumer): CheckResult;
/** A Makefile's rules, and the targets a `make TARGET` reaches. */
export interface Makefile {
    rules: Map<string, {
        deps: string[];
        recipe: string;
    }>;
    reachable(target: string): Set<string>;
}
/**
 * The consumer's Makefile as `{ rules, reachable(target) }`: each rule's
 * prerequisites and recipe text, and every target a `make TARGET` reaches by
 * following prerequisites. Parsed, not run - running `make` here would run the
 * gates themselves. `null` when there is no Makefile. Its `include` and
 * `-include` lines are followed to the files that exist, so a gate defined in a
 * shared `.mk` fragment is part of what `make ci` reaches.
 */
export declare function readMakefile(root: string, io?: ConsumerIo): Makefile | null;
/**
 * The package scripts CI runs for this caller, from the contract itself: every
 * script requirement of an active profile marked `makeCi` (the check and
 * test-unit workflows) whose toggle is on. `on` holds the toggles known to be on; `maybe` adds
 * the ones wired to an expression, so neither direction of the gate-set check
 * fails on a value it cannot read.
 */
export declare function ciScripts(contract: Contract, uses: Set<string>, inputs: CallerInputs, profiles?: string[] | null, stack?: string | null): CiScripts;
/**
 * Every requirement, resolved against one consumer, which then holds the active
 * profiles and the scripts CI runs (`CheckedConsumer`).
 */
export declare function check(contract: Contract, consumer: Consumer, { profiles }?: {
    profiles?: string[] | null;
}): Finding<Requirement>[];
export declare function formatResult(result: Finding): string;
/** The consumer guide at the pin consumers call, for a link to one of its sections. */
export declare const GUIDE = "https://github.com/blinkbitcoin/shared-workflows/blob/v0/docs/consumer-guide.md";
/** The stack line every report starts with, so a skipped row's reason is never a surprise. */
export declare const stackLine: ({ stack, reason }: NativeStack) => string;
export declare function summaryTable(results: Finding[], stack?: NativeStack | null): string;
/**
 * The package.json scripts and caller inputs that would clear every failure,
 * after the stack they were judged against: a wrong stack is the one mistake
 * that makes every other line of it wrong.
 */
export declare function skeleton(results: Finding[], stack?: NativeStack | null): string;
/** The command line of `check-contract`. */
export interface ContractOptions {
    root: string;
    /** The profiles --profile names, or null for the ones the callers switch on. */
    profiles: string[] | null;
    json: boolean;
    skeleton: boolean;
    nativeStack: string;
}
export declare function parseArgs(argv: string[], cwd?: string): ContractOptions;
/** Where the program's output goes: a stream, or anything with its `write`. */
export interface Writable {
    write(text: string): unknown;
}
/** What the program touches outside itself. */
export interface ContractEnvironment {
    io: ConsumerIo;
    stdout: Writable;
    stderr: Writable;
    env: NodeJS.ProcessEnv;
    cwd: string;
    contractFile?: string | undefined;
    callerPermissionsFile?: string | undefined;
}
/**
 * The whole program, returning its exit code. Everything it touches outside
 * itself arrives through the second argument, so the tests run every path of
 * it in-process; the defaults are the real process. `cwd` is the root checked
 * when there is no `--root`, `contractFile` the contract read, this
 * package's own contract.json unless given, and `callerPermissionsFile` the
 * table of what each workflow needs its caller to grant, this package's own
 * caller-permissions.json unless given.
 */
export declare function main(argv: string[], { io, stdout, stderr, env, cwd, contractFile, callerPermissionsFile, }?: Partial<ContractEnvironment>): number;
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
export declare function isProgram(moduleUrl: string, scriptPath: string | undefined): boolean;
export {};
