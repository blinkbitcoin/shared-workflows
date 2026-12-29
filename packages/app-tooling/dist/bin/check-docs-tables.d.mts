#!/usr/bin/env node
export declare const MAX_LINE = 120;
export declare const DOC_GLOBS: string[];
export declare const DOC_EXCLUDES: string[];
/**
 * Every fenced block in `lines`, as
 * `{ info, indent, start, end, closed, body }`. `start`/`end` are 0-based
 * indices of the opening and closing delimiters (`end` is `lines.length` and
 * `closed` is false when the fence is never closed); `body` is the content with
 * the opening fence's indentation removed; `info` is the lowercased first word
 * of the info string.
 *
 * Shared by both docs checks — the table check must not measure a code block,
 * the diagram check wants the mermaid ones — so there is one answer to "am I
 * inside a fence". A fence closes only on a delimiter of the same character,
 * at least as long, with nothing after it. That is what makes a ```mermaid
 * inside a ````-fence its content rather than a diagram, and what stops a
 * four-backtick block containing a three-backtick line from desyncing the
 * scanner for the rest of the file.
 */
export declare function fencedBlocks(lines: any): {
    char: string | undefined;
    length: number;
    indent: number;
    info: string;
    start: number;
    body: never[];
    end: any;
    closed: boolean;
}[];
/**
 * Every table cell line in `markdown` wider than `max`, as
 * `{ line, column, width, text }` with 1-based line and column numbers. Fenced
 * code blocks and separator rows are skipped; a cell is measured per `<br>`
 * segment, because that is what a rendered line is.
 */
export declare function overlongTableLines(markdown: any, max?: number): any[];
/** One report line per finding, for the terminal and the CI log. */
export declare function formatFindings(file: any, findings: any, max?: number): any;
/** The doc set, with the excluded subtrees dropped. */
export declare function docFiles(globs?: string[], excludes?: string[]): any[];
/**
 * `[--max N] [file...]` as `{ max, files }`: the width limit (MAX_LINE unless
 * given) and the files to check (the whole doc set when none are named).
 */
export declare function parseArgs(argv: any): {
    max: number;
    files: any[];
};
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, read, listDocs, }?: {
    error?: ((...data: any[]) => void) | undefined;
    listDocs?: typeof docFiles | undefined;
    log?: ((...data: any[]) => void) | undefined;
    read?: ((file: any) => string) | undefined;
}): 0 | 1;
