#!/usr/bin/env node
// Coverage rows with nothing to cover.
//
//   check-coverage-empty [SUMMARY]   (default: coverage/coverage-summary.json)
//
// A re-export barrel or a type-only module has zero statements, so istanbul
// prints it as 0% in every column while the totals stay at 100% — noise that
// reads as a hole, and a silent way to add an untested file without moving the
// number. The house rule: such modules go in `coveragePathIgnorePatterns` with
// a reason, and this check (run by `make test-coverage`, after the Jest run)
// fails when one slips through.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isProgram } from '../lib/is-program.mts';
import { answerHelp } from '../lib/usage.mts';

export const SUMMARY_PATH = 'coverage/coverage-summary.json';

/** Files in a coverage-summary.json with no statements at all. */
/** Istanbul's `coverage-summary.json`, as read here: a row per file, and the `total` row. */
export type CoverageSummary = Record<string, { statements?: { total?: number } }>;

export function emptyCoverageFiles(summary: CoverageSummary): string[] {
  return Object.entries(summary)
    .filter(([file, metrics]) => file !== 'total' && metrics?.statements?.total === 0)
    .map(([file]) => file);
}

/** Rows in a coverage-summary.json, excluding the `total` row. */
export function summaryFiles(summary: CoverageSummary): string[] {
  return Object.keys(summary).filter((file) => file !== 'total');
}

/** One report line per empty file, pointing at the fix. */
export function formatEmptyFiles(files: string[], root = process.cwd()): string[] {
  return files.map(
    (file) =>
      `${path.relative(root, file)} has no statements to cover — add it to coveragePathIgnorePatterns in jest.config.ts, with a reason (re-export barrel or type-only module)`,
  );
}

/**
 * Read and parse the summary. An absent or unreadable report is a failure, not
 * a pass: without it the check would be silently vacuous, which is exactly what
 * happens if `json-summary` is dropped from `coverageReporters`.
 */
export function readSummary(
  file = SUMMARY_PATH,
): { summary: CoverageSummary; error?: undefined } | { summary?: undefined; error: string } {
  try {
    return { summary: JSON.parse(readFileSync(file, 'utf8')) as CoverageSummary };
  } catch (e) {
    return {
      error: `${file} is missing or unreadable (${(e as Error).message}) — run \`make test-coverage\`, and keep 'json-summary' in jest.config.ts's coverageReporters`,
    };
  }
}

/** Command-line entry; returns the exit code. */
export function main(
  summaryFile = SUMMARY_PATH,
  { log = console.log, error = console.error }: { log?: (line: string) => void; error?: (line: string) => void } = {},
): number {
  if (answerHelp([summaryFile], import.meta.url, log)) return 0;
  const report = readSummary(summaryFile);
  if (report.summary === undefined) {
    error(report.error);
    return 1;
  }
  const { summary } = report;
  const empty = emptyCoverageFiles(summary);
  if (empty.length > 0) {
    for (const line of formatEmptyFiles(empty)) error(line);
    return 1;
  }
  log(`coverage: no empty rows (${summaryFiles(summary).length} files)`);
  return 0;
}

if (isProgram(import.meta.url, process.argv[1])) process.exitCode = main(process.argv[2]);
