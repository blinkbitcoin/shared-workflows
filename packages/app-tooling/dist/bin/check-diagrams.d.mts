#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
export declare const MERMAID_CLI = "@mermaid-js/mermaid-cli@11.16.0";
/**
 * Every fenced mermaid block in `markdown`, as `{ line, code }` with `line` the
 * 1-based line of the opening fence. Handles indented fences (a block inside a
 * list item) and nested fences: a ```` ```mermaid ```` inside a longer fence is
 * that outer block's content, not a diagram.
 */
export declare function extractMermaidBlocks(markdown: any): {
    line: number;
    code: string;
}[];
/** The subset of `files` that contains at least one mermaid block. */
export declare function filesWithMermaid(files: any, read: any): any;
export declare const BROWSER_PATHS: (string | undefined)[];
/** The first entry of `paths` that exists, or undefined. */
export declare function findBrowser(paths?: (string | undefined)[], exists?: typeof existsSync): string | undefined;
/**
 * Writes the puppeteer config `mmdc -p` takes, and returns its path.
 *
 * `--no-sandbox` because a CI container has no user namespace to sandbox with,
 * and `--disable-dev-shm-usage` because its /dev/shm is smaller than Chromium
 * assumes. Both are inert on a developer machine, so there is one code path.
 */
export declare function writePuppeteerConfig(dir: any, executablePath: any): string;
export declare const PROBE_DIAGRAM = "graph TD;\n  A-->B;";
/**
 * Whether `run` can render at all, decided by rendering PROBE_DIAGRAM — a
 * known-good diagram — rather than by reading the parser's complaints.
 *
 * The earlier version sniffed `mmdc`'s stderr for words like "network" or
 * "command not found" to tell an offline npx from a broken diagram. That was
 * unsound: `mmdc` echoes the diagram source back in its parse errors
 * ("...for text: <the block>"), so a malformed diagram containing any of those
 * words classified itself as an environment problem and turned the gate off.
 * The one failure mode a gate must not have. Availability is now settled once,
 * before a single doc block is read, and every later non-zero exit is the
 * diagram's fault by construction.
 */
export declare function probeToolchain(run: any): {
    available: boolean;
    stderr?: undefined;
} | {
    available: boolean;
    stderr: any;
};
/** `message` without npx's own config chatter, which is never the diagnosis. */
export declare function cleanOutput(message: any, lines?: number): any;
/** One report line per broken block, pointing at the fence that opened it. */
export declare function formatParseError(file: any, block: any, message: any): string;
/**
 * Check one block with `run(code)`, which must return `{ status, stderr }`.
 * Called only after `probeToolchain` said the toolchain works, so a non-zero
 * exit here is a parse failure and nothing else.
 */
export declare function checkBlock(file: any, block: any, run: any): {
    ok: boolean;
    error?: undefined;
} | {
    ok?: undefined;
    error: string;
};
/** Docs changed against origin/main, or undefined when git cannot tell. */
export declare function changedDocs(exec?: typeof execFileSync): string[] | undefined;
export declare function mmdcRunner(dir: any, spawn?: typeof spawnSync, browser?: string | undefined): (code: any) => {
    status: number | null;
    stderr: string;
};
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, env, read, listDocs, changed, runner, }?: {
    changed?: typeof changedDocs | undefined;
    env?: NodeJS.ProcessEnv | undefined;
    error?: ((...data: any[]) => void) | undefined;
    listDocs?: (() => any[]) | undefined;
    log?: ((...data: any[]) => void) | undefined;
    read?: ((file: any) => string) | undefined;
    runner?: typeof mmdcRunner | undefined;
}): 0 | 1;
