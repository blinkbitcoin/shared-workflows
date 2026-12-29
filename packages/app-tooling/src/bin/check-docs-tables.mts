#!/usr/bin/env node
// Markdown tables on GitHub share the page width in proportion to their content:
// one long cell squeezes every other column until its code spans wrap character
// by character (`make`&nbsp;/ `check-`&nbsp;/ `docs`). The house rule: write a
// table cell as lines of at most MAX_LINE visible characters, broken with
// `<br>`. This finds the cells that break it so `make check-docs` fails instead
// of a reviewer noticing after the merge.
//
//   check-docs-tables [--max N] [file...]   (default: 120, over every doc)
//
// 120, not the 72 the sibling repos use: theirs is tuned for narrow package
// READMEs on npm, while these tables are read on GitHub at full page width and
// document long command lines. Measured against this repo, 72 flags 117 lines
// and 120 flags only the rows that actually squeeze a neighbouring column.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { isProgram } from '../lib/is-program.mts';
import { answerHelp } from '../lib/usage.mts';

export const MAX_LINE = 120;

// The docs GitHub renders for this repo. `docs/superpowers/**` is excluded:
// those are agent plans and specs, not published documentation, and they carry
// wide tables on purpose.
export const DOC_GLOBS = ['README.md', 'AGENTS.md', 'CONTRIBUTING.md', 'SECURITY.md', 'docs/**/*.md'];
export const DOC_EXCLUDES = ['docs/superpowers/'];

/** A fenced block of a markdown file; `char` and `length` are its opening delimiter's. */
export interface FencedBlock {
  char: string;
  length: number;
  indent: number;
  info: string;
  start: number;
  end: number;
  closed: boolean;
  body: string[];
}

/** A table cell line that is too wide. */
export interface Finding {
  line: number;
  column: number;
  width: number;
  text: string;
}

/** The arguments, parsed. */
export interface Options {
  max: number;
  files: string[];
}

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
export function fencedBlocks(lines: string[]): FencedBlock[] {
  const blocks: FencedBlock[] = [];
  let open: Omit<FencedBlock, 'end' | 'closed'> | null = null;
  for (const [i, line] of lines.entries()) {
    const match = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(line);
    // All three groups take part in every match.
    const [, indent, fence, rest] = (match ?? []) as string[];
    if (open) {
      const closes =
        fence !== undefined && fence[0] === open.char && fence.length >= open.length && rest?.trim() === '';
      if (closes) {
        blocks.push({ ...open, end: i, closed: true });
        open = null;
      } else {
        open.body.push(line.slice(open.indent));
      }
      continue;
    }
    if (match) {
      open = {
        char: (fence as string).charAt(0),
        length: (fence as string).length,
        indent: (indent as string).length,
        info: ((rest as string).trim().split(/\s+/)[0] as string).toLowerCase(),
        start: i,
        body: [],
      };
    }
  }
  if (open) blocks.push({ ...open, end: lines.length, closed: false });
  return blocks;
}

/** 0-based indices of every line inside a fenced block, delimiters included. */
function fencedLines(lines: string[]) {
  const inside = new Set<number>();
  for (const block of fencedBlocks(lines)) {
    for (let i = block.start; i <= Math.min(block.end, lines.length - 1); i++) inside.add(i);
  }
  return inside;
}

// Visible width of a cell line: markdown and HTML decoration takes no space on
// the rendered page.
function stripTags(text: string) {
  let previous: string;
  let current = text;
  do {
    previous = current;
    current = current.replace(/<[^>]*>/g, '');
  } while (current !== previous); // nested or partial tags: repeat until stable
  return current;
}

function visible(text: string) {
  return stripTags(text)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // links become their text
    .replace(/[`*_]/g, '') // code spans, emphasis
    .replace(/&nbsp;/g, ' ')
    .trim();
}

const isTableRow = (line: string) => /^\s*\|.*\|\s*$/.test(line);
const isSeparator = (line: string) => /^\s*\|(\s*:?-+:?\s*\|)+\s*$/.test(line);

/** A row's cells, ignoring the outer pipes and any escaped `\|`. */
function cells(line: string) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

/**
 * Every table cell line in `markdown` wider than `max`, as
 * `{ line, column, width, text }` with 1-based line and column numbers. Fenced
 * code blocks and separator rows are skipped; a cell is measured per `<br>`
 * segment, because that is what a rendered line is.
 */
export function overlongTableLines(markdown: string, max: number = MAX_LINE): Finding[] {
  const findings: Finding[] = [];
  const lines = markdown.split('\n');
  const inFence = fencedLines(lines);
  for (const [i, line] of lines.entries()) {
    if (inFence.has(i) || !isTableRow(line) || isSeparator(line)) continue;
    cells(line).forEach((cell, column) => {
      for (const segment of cell.split(/<br\s*\/?>/i)) {
        const width = visible(segment).length;
        if (width > max) {
          findings.push({ line: i + 1, column: column + 1, width, text: visible(segment) });
        }
      }
    });
  }
  return findings;
}

/** One report line per finding, for the terminal and the CI log. */
export function formatFindings(file: string, findings: Finding[], max: number = MAX_LINE): string[] {
  return findings.map(
    (f) =>
      `${file}:${f.line}: table cell (column ${f.column}) has a ${f.width}-character line, limit ${max} — break it with <br>: "${f.text.slice(0, 60)}…"`,
  );
}

/**
 * The files one doc-set pattern names. Three shapes, the ones a doc set needs:
 * a file (`README.md`), a directory's own files (`dir/*.md`) and a directory
 * tree (`dir/**\/*.md`). Node's globSync would do this, but not on every node
 * this package supports.
 */
function expand(glob: string): string[] {
  const tree = /^(.*)\/\*\*\/\*(\.[A-Za-z0-9]+)$/.exec(glob);
  const flat = /^(.*)\/\*(\.[A-Za-z0-9]+)$/.exec(glob) ?? /^()\*(\.[A-Za-z0-9]+)$/.exec(glob);
  if (!tree && !flat) return existsSync(glob) && statSync(glob).isFile() ? [glob] : [];
  const [, dir, extension] = (tree ?? flat) as RegExpExecArray;
  const base = dir || '.';
  if (!existsSync(base)) return [];
  return readdirSync(base, { recursive: Boolean(tree) })
    .map(String)
    .filter((name) => name.endsWith(extension as string) && statSync(path.join(base, name)).isFile())
    .map((name) => (dir ? `${dir}/${name.split(path.sep).join('/')}` : name));
}

/** The doc set, with the excluded subtrees dropped. */
export function docFiles(globs: string[] = DOC_GLOBS, excludes: string[] = DOC_EXCLUDES): string[] {
  return [...new Set(globs.flatMap(expand))]
    .filter((file) => !excludes.some((prefix) => file.startsWith(prefix)))
    .toSorted();
}

/**
 * `[--max N] [file...]` as `{ max, files }`: the width limit (MAX_LINE unless
 * given) and the files to check (the whole doc set when none are named).
 */
export function parseArgs(argv: string[]): Options {
  const files: string[] = [];
  let max = MAX_LINE;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== '--max') {
      files.push(argv[i] as string);
      continue;
    }
    max = Number(argv[++i]);
    if (!Number.isInteger(max) || max < 1) throw new Error(`--max needs a positive whole number, got ${argv[i]}`);
  }
  return { max, files };
}

/** What `main` reads and writes, each replaceable in a test. */
export interface DocsTablesIo {
  log?: (line: string) => void;
  error?: (line: string) => void;
  read?: (file: string) => string;
  listDocs?: () => string[];
}

/** Command-line entry; returns the exit code. */
export function main(
  argv: string[] = process.argv.slice(2),
  {
    log = console.log,
    error = console.error,
    read = (file) => readFileSync(file, 'utf8'),
    listDocs = docFiles,
  }: DocsTablesIo = {},
): number {
  if (answerHelp(argv, import.meta.url, log)) return 0;
  let options: Options;
  try {
    options = parseArgs(argv);
  } catch (e) {
    error(`docs tables: ${(e as Error).message}`);
    return 1;
  }
  const { max } = options;
  const files = options.files.length > 0 ? options.files : listDocs();
  let problems = 0;
  for (const file of files) {
    for (const line of formatFindings(file, overlongTableLines(read(file), max), max)) {
      error(line);
      problems++;
    }
  }
  if (problems > 0) {
    error(`docs tables: ${problems} over-wide table line(s), limit ${max}`);
    return 1;
  }
  log(`docs tables ok (${files.length} files)`);
  return 0;
}

if (isProgram(import.meta.url, process.argv[1])) process.exitCode = main();
