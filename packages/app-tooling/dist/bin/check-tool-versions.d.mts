#!/usr/bin/env node
import { type SpawnSyncReturns } from 'node:child_process';
/** How one tool is asked its version and held to the pin (versions.json `tools.<name>`). */
export interface ToolSpec {
    version: string;
    /** The arguments that make it print its version; `--version` when absent. */
    args?: string[];
    /** A regular expression whose first group, or whole match, is the version. */
    pattern?: string;
    /** `major` holds only the first part to the pin; anything else is exact. */
    match?: 'exact' | 'major';
}
/** The part of versions.json this program reads. */
export interface VersionTable {
    tools: Record<string, ToolSpec>;
}
/** What one tool turned out to be. */
export type ToolResult = {
    name: string;
    status: 'unknown';
} | {
    name: string;
    status: 'missing';
    want: string;
} | {
    name: string;
    status: 'ok' | 'mismatch';
    want: string;
    found: string | undefined;
};
/** What running a tool gave: `status: null` when the command never started. */
export type ToolRun = {
    status: null;
} | Pick<SpawnSyncReturns<string>, 'status' | 'stdout' | 'stderr'>;
/** Runs one tool with its version arguments. */
export type ToolRunner = (name: string, args: string[]) => ToolRun;
/** Where the program writes; process.stdout and process.stderr by default. */
export interface Writable {
    write(text: string): unknown;
}
/** versions.json, as `{ tools: { name: { version, args, match } } }`. */
export declare function readVersions(file?: string): VersionTable;
export declare function extractVersion(output: string | null | undefined, pattern?: string): string | undefined;
/** Whether `found` satisfies `want` under `match` ("exact" or "major"). */
export declare function satisfies(found: string | undefined, want: string | number, match?: string): boolean;
/**
 * Checks `names` against `table`, returning one result per tool. `run` is
 * injected so the tests never depend on what is installed.
 */
export declare function checkTools(table: VersionTable, names: string[], run: ToolRunner): ToolResult[];
export declare function formatResult(result: ToolResult): string;
/**
 * Runs one tool the way `checkTools` wants it run: `{ status: null }` when the
 * command never started, the spawnSync result otherwise.
 */
export declare function runTool(name: string, args: string[]): ToolRun;
/**
 * The whole program, returning its exit code. The table, the tool runner and
 * both output streams arrive through the second argument, so the tests run
 * every path of it in-process; the defaults are the real ones.
 */
export declare function main(argv: string[], { table, run, stdout, stderr, }?: {
    table?: VersionTable;
    run?: ToolRunner;
    stdout?: Writable;
    stderr?: Writable;
}): number;
/**
 * Whether the module at `moduleUrl` was run as a program, given the script path
 * node was started with (`process.argv[1]`), rather than imported.
 *
 * `realpathSync`, not `path.resolve` alone: node resolves symlinks when it loads
 * a module, so `import.meta.url` is the real path while `process.argv[1]` is
 * what the caller typed. A package manager installs a `bin` entry into
 * node_modules/.bin as a link, so the advertised `pnpm exec check-tool-versions`
 * made the two differ - and this guard then said "imported": no output, exit 0,
 * a version gate that silently passed. Only `node packages/.../bin/x.mjs`, the
 * path `make check-tool-versions` happens to use, ever ran.
 */
export declare function isProgram(moduleUrl: string, scriptPath: string | undefined): boolean;
