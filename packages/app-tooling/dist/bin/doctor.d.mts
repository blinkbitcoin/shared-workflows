#!/usr/bin/env node
import { type PlatformScope } from '../lib/doctor-scope.mts';
import { type ConsumerIo } from './check-contract.mts';
export declare const DEFAULTS: string;
/** A version as its major, minor and patch numbers. */
export type Version = [major: number, minor: number, patch: number];
/** What every entry of doctor.requirements.json may say, whatever its section. */
export interface RequirementEntry {
    name: string;
    /** The command that fixes it. */
    hint: string;
    /** Only where this file exists in the repository. */
    when?: string;
    /** Only on this operating system. */
    platform?: string;
    /** Only as much as the repository builds this platform. */
    needs?: keyof PlatformScope;
    optional?: boolean;
    /** In a repository's own file: drops the package's entry of this name. */
    skip?: boolean;
}
/** An entry whose command must succeed. */
export interface CommandRequirement extends RequirementEntry {
    command: string;
}
/** An entry whose command prints a version, which must be at least `minimum`. */
export interface ToolRequirement extends CommandRequirement {
    minimum: string;
}
/** What the doctor checks: versioned tools, commands that must succeed, variables that must be set. */
export interface Requirements {
    tools: ToolRequirement[];
    commands: CommandRequirement[];
    env: RequirementEntry[];
}
/** A doctor.requirements.json: any section may be left out, and a skipped entry holds only its name. */
export type RequirementsFile = {
    [Section in keyof Requirements]?: Partial<Requirements[Section][number]>[];
};
/** What one probe found. */
export type ProbeResult = {
    ok: true;
    version?: string;
} | {
    ok: false;
    reason: string;
};
/** Runs a shell command and returns what it printed; throws when it fails, as `execSync` does. */
export type CommandRunner = (command: string, options: {
    encoding: 'utf8';
    stdio: ['ignore', 'pipe', 'pipe'];
}) => string;
/** What sync-tooling finds of an app, as far as the doctor reads it (sync-tooling's `syncFindings`). */
export interface RepositoryFindings {
    problems: string[];
    /** The problems among them sync-tooling cannot fix. */
    manual: string[];
    notes: string[];
    appToolingMissing: boolean;
    packageManager: string;
    /** The installed version of this package, when it is older than sync-tooling. */
    predates?: string | null;
    /** This family's packages linked to a local clone. */
    linked?: {
        name: string;
        spec: string;
    }[];
}
/** sync-tooling run with this package not installed: its own usage line (the doctor test holds the two equal). */
export declare const BOOTSTRAP = "pnpm dlx --package=\"github:blinkbitcoin/shared-workflows#v0&path:/packages/app-tooling\" sync-tooling";
export declare function parseVersion(output: string): Version | null;
export declare function compareVersions(a: Version, b: Version): -1 | 0 | 1;
/** A versioned tool: found, and at least its minimum. `run` is injectable. */
export declare function checkTool(tool: Pick<ToolRequirement, 'command' | 'minimum'>, run?: CommandRunner): ProbeResult;
/** A pass/fail probe: no version to parse, the exit status is the answer. */
export declare function checkCommand(entry: Pick<CommandRequirement, 'command'>, run?: CommandRunner): ProbeResult;
/**
 * The package's requirements with a repository's on top: an entry of the same
 * name replaces the package's, a new one is added, and `"skip": true` drops it.
 */
export declare function mergeRequirements(base: RequirementsFile, local?: RequirementsFile): Requirements;
/** The requirements for the repository at `root`. A malformed file throws, naming it. */
export declare function readRequirements(root: string, { defaults }?: {
    defaults?: string;
}): Requirements;
/** The command that applies sync-tooling's findings in this app, given how it can run there. */
export declare function syncFix(findings: Pick<RepositoryFindings, 'appToolingMissing' | 'packageManager' | 'predates'>): string;
/** What `check` assumes with no scope: every platform required. */
export declare const EVERYTHING: PlatformScope;
/** What `check` touches outside itself, and what it holds the requirements to. */
export interface CheckOptions {
    root?: string;
    platform?: string;
    env?: NodeJS.ProcessEnv;
    run?: CommandRunner;
    write: (text: string) => unknown;
    exists?: (file: string) => boolean;
    scope?: PlatformScope;
    syncFindings?: ((root: string) => RepositoryFindings | null) | null;
}
/**
 * The doctor itself; returns the exit code. Everything it touches is
 * injectable, so a test decides what is installed, what is set, which files
 * the repository has and what it builds (`scope`, lib/doctor-scope.mts).
 */
export declare function check(req: Requirements, { root, platform, env, run, write, exists, scope, syncFindings: findingsOf, }: CheckOptions): number;
/**
 * What the repository at `root` builds, for `check`: lib/doctor-scope.mts over
 * what check-contract reads of it. One it cannot read has every tool checked,
 * and sync-tooling's findings say why it cannot.
 */
export declare function repositoryScope(root: string, { platform, repositoryIo }?: {
    platform?: string;
    repositoryIo?: ConsumerIo;
}): PlatformScope;
/** What `main` touches outside itself: `check`'s options, and what it reads them with. */
export interface DoctorOptions extends Omit<Partial<CheckOptions>, 'root'> {
    cwd?: string;
    error?: (line: string) => unknown;
    /** The requirements file read before the repository's own. */
    defaults?: string;
    repositoryIo?: ConsumerIo;
}
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { cwd, write, error, ...io }?: DoctorOptions): number;
