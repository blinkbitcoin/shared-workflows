/**
 * The shared command of every script the contract requires. Each runs a
 * program or check this package ships or a pinned tool, so an app that keeps
 * these keeps no command of its own. check:ci alone is a make target: the
 * shared Makefile include runs the CI lint together with the checks around it.
 * check:types runs TypeScript 7 through the @typescript/native alias by path:
 * the app keeps TypeScript 6 as `typescript` for the tools that import its
 * JavaScript API (Expo, Jest), and both packages install a `tsc` command.
 */
export declare const SHARED_SCRIPTS: Record<string, string>;
/**
 * The shared command of a script no workflow calls, which sync-tooling's ESLint
 * and Prettier rewrite (scriptsRunning below) gives an app whose own copy ran
 * one of them.
 * fix:lint fixes with both linters as check:lint checks with both, with the
 * same paths and flags: Biome's `check --write` applies its safe fixes, the
 * formatting and the import order, and oxlint's `--fix` "fixes as many issues
 * as possible; only unfixed issues are reported" (`oxlint --help`, 1.95.0).
 */
export declare const SHARED_FIX_SCRIPTS: Record<string, string>;
/** The shared command for the script `name`, from either table, or undefined. */
export declare function sharedCommand(name: string): string | undefined;
/**
 * `command` without the commands in it that run `tool` (eslint, prettier), the
 * rest joined by the separator (`&&`, `||` or `;`) each had before it; '' when
 * nothing else is left.
 */
export declare function withoutCalls(command: string, tool: string): string;
/** A script that runs a removed tool; `want` is null when the script goes. */
export interface ScriptChange {
    name: string;
    have: string;
    want: string | null;
}
/**
 * The app's scripts that run `tool`, a tool sync-tooling removes, as
 * `{ name, have, want }`: `want` is the shared command for that name (a
 * required script's, or fix:lint's), else the script without its `tool`
 * commands, or null when it runs nothing else and goes. A script that still
 * runs a removed tool would fail once the tool is gone, and knip reports its
 * binary unlisted.
 */
export declare function scriptsRunning(scripts: Record<string, string> | undefined, tool: string): ScriptChange[];
/** `scripts` with each of `changed` (scriptsRunning) set to what it wants, or removed when that is null. */
export declare function withScripts(scripts: Record<string, string> | undefined, changed: readonly Pick<ScriptChange, 'name' | 'want'>[]): Record<string, string>;
