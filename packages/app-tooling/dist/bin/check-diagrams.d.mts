#!/usr/bin/env node
import { type ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
export declare const MERMAID_CLI = "@mermaid-js/mermaid-cli@11.16.0";
/** A fenced mermaid block: the line of its opening fence and the diagram. */
export interface MermaidBlock {
    line: number;
    code: string;
}
/** What one render answered. */
export interface Render {
    status: number | null;
    stderr?: string;
}
/** Renders one diagram. */
export type Renderer = (code: string) => Render;
/** Whether the toolchain can render at all, and what it said when it cannot. */
export type Probe = {
    available: true;
} | {
    available: false;
    stderr: string | undefined;
};
/** What `mmdcRunner` needs of `spawnSync`. */
export type Spawn = (command: string, args: string[], options: {
    encoding: 'utf8';
}) => {
    status: number | null;
    stdout?: string;
    stderr?: string;
    error?: Error;
};
/** What `changedDocs` needs of `execFileSync`. */
export type Exec = (file: string, args: string[], options: ExecFileSyncOptionsWithStringEncoding) => string;
/**
 * Every fenced mermaid block in `markdown`, as `{ line, code }` with `line` the
 * 1-based line of the opening fence. Handles indented fences (a block inside a
 * list item) and nested fences: a ```` ```mermaid ```` inside a longer fence is
 * that outer block's content, not a diagram.
 */
export declare function extractMermaidBlocks(markdown: string): MermaidBlock[];
/** The subset of `files` that contains at least one mermaid block. */
export declare function filesWithMermaid(files: string[], read: (file: string) => string): string[];
export declare const BROWSER_PATHS: (string | undefined)[];
/** The first entry of `paths` that exists, or undefined. */
export declare function findBrowser(paths?: (string | undefined)[], exists?: (path: string) => boolean): string | undefined;
/**
 * Writes the puppeteer config `mmdc -p` takes, and returns its path.
 *
 * `--no-sandbox` because a CI container has no user namespace to sandbox with,
 * and `--disable-dev-shm-usage` because its /dev/shm is smaller than Chromium
 * assumes. Both are inert on a developer machine, so there is one code path.
 */
export declare function writePuppeteerConfig(dir: string, executablePath?: string): string;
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
export declare function probeToolchain(run: Renderer): Probe;
/** `message` without npx's own config chatter, which is never the diagnosis. */
export declare function cleanOutput(message: string | null | undefined, lines?: number): string;
/** One report line per broken block, pointing at the fence that opened it. */
export declare function formatParseError(file: string, block: Pick<MermaidBlock, 'line'>, message: string | undefined): string;
/**
 * Check one block with `run(code)`, which must return `{ status, stderr }`.
 * Called only after `probeToolchain` said the toolchain works, so a non-zero
 * exit here is a parse failure and nothing else.
 */
export declare function checkBlock(file: string, block: MermaidBlock, run: Renderer): {
    ok?: true;
    error?: string;
};
/** Docs changed against origin/main, or undefined when git cannot tell. */
export declare function changedDocs(exec?: Exec): string[] | undefined;
export declare function mmdcRunner(dir: string, spawn?: Spawn, browser?: string | undefined): Renderer;
/** What `main` reads, writes and renders with, each replaceable in a test. */
export interface DiagramsIo {
    log?: (line: string) => void;
    error?: (line: string) => void;
    env?: NodeJS.ProcessEnv;
    read?: (file: string) => string;
    listDocs?: () => string[];
    changed?: () => string[] | undefined;
    runner?: (dir: string) => Renderer;
}
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, env, read, listDocs, changed, runner, }?: DiagramsIo): number;
