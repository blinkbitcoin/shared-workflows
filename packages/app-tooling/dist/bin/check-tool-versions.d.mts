#!/usr/bin/env node
/** versions.json, as `{ tools: { name: { version, args, match } } }`. */
export declare function readVersions(file?: string): any;
export declare function extractVersion(output: any, pattern: any): any;
/** Whether `found` satisfies `want` under `match` ("exact" or "major"). */
export declare function satisfies(found: any, want: any, match: any): boolean;
/**
 * Checks `names` against `table`, returning one result per tool. `run` is
 * injected so the tests never depend on what is installed.
 */
export declare function checkTools(table: any, names: any, run: any): any;
export declare function formatResult(result: any): string;
/**
 * Runs one tool the way `checkTools` wants it run: `{ status: null }` when the
 * command never started, the spawnSync result otherwise.
 */
export declare function runTool(name: any, args: any): import("node:child_process").SpawnSyncReturns<string> | {
    status: null;
};
/**
 * The whole program, returning its exit code. The table, the tool runner and
 * both output streams arrive through the second argument, so the tests run
 * every path of it in-process; the defaults are the real ones.
 */
export declare function main(argv: any, { table, run, stdout, stderr }?: {
    run?: typeof runTool | undefined;
    stderr?: (NodeJS.WriteStream & {
        fd: 2;
    }) | undefined;
    stdout?: (NodeJS.WriteStream & {
        fd: 1;
    }) | undefined;
    table?: any;
}): 0 | 1;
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
export declare function isProgram(moduleUrl: any, scriptPath: any): boolean;
