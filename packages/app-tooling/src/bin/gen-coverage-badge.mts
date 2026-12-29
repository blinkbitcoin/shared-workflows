#!/usr/bin/env node
// Renders the coverage badge from the measured number instead of a hardcoded
// shields.io URL. The number comes from Jest's `json-summary` reporter
// (`coverage/coverage-summary.json`), never from scraping the HTML report.
//
//   gen-coverage-badge                    measure
//   gen-coverage-badge --status failing   red placeholder
//   gen-coverage-badge --status pending   yellow placeholder
//
// A placeholder is what CI writes when Unit *failed*; a Unit that merely
// skipped writes nothing at all, so a red checks run leaves the branch's
// badge as it was. `--out` and `--summary` exist for tests and for a CI layout
// that keeps its artifacts elsewhere. gen-badges calls the same writer.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  BADGE_DIR,
  BadgeError,
  type Coverage,
  type CoverageSummary,
  coverageFrom,
  PLACEHOLDERS,
  parseStatus,
  renderBadgeJson,
  renderBadgeSvg,
  SUMMARY_PATH,
} from '../lib/badge.mts';
import { isProgram } from '../lib/is-program.mts';
import { answerHelp } from '../lib/usage.mts';

export { BADGE_DIR, SUMMARY_PATH };

/** `--name value` out of argv, or `fallback`. */
export function argValue(argv: readonly string[], name: string, fallback: string): string {
  const i = argv.indexOf(name);
  return i === -1 || argv[i + 1] === undefined ? fallback : (argv[i + 1] as string);
}

/**
 * Write `coverage.svg` + `coverage.json` into `outDir` and return the rendered
 * `{ message, color, detail }`. `status` non-null renders a placeholder and
 * reads no summary at all.
 */
export function writeCoverageBadge({
  outDir = BADGE_DIR,
  summaryFile = SUMMARY_PATH,
  status = null,
}: {
  outDir?: string;
  summaryFile?: string;
  status?: string | null;
} = {}): Coverage {
  let result: Coverage;
  if (status) {
    // A status that is not one of the placeholders has no colour, and rendering it is a BadgeError.
    const color = (PLACEHOLDERS as Record<string, string>)[status] as string;
    result = { message: status, color, detail: 'placeholder' };
  } else {
    let summary: CoverageSummary;
    try {
      summary = JSON.parse(readFileSync(summaryFile, 'utf8')) as CoverageSummary;
    } catch (e) {
      throw new BadgeError(
        `gen-coverage-badge: ${summaryFile} is missing or unreadable (${(e as Error).message}) — run \`make test-coverage\` first`,
      );
    }
    result = coverageFrom(summary);
  }
  const badge = { label: 'Coverage', message: result.message, color: result.color };
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, 'coverage.svg'), renderBadgeSvg(badge));
  writeFileSync(path.join(outDir, 'coverage.json'), renderBadgeJson(badge));
  return result;
}

/** Command-line entry; returns the exit code. */
export function main(
  argv = process.argv.slice(2),
  { log = console.log, error = console.error }: { log?: (line: string) => void; error?: (line: string) => void } = {},
): number {
  if (answerHelp(argv, import.meta.url, log)) return 0;
  try {
    const status = parseStatus(argv);
    const { message, detail } = writeCoverageBadge({
      outDir: argValue(argv, '--out', BADGE_DIR),
      summaryFile: argValue(argv, '--summary', SUMMARY_PATH),
      status,
    });
    log(`gen-coverage-badge: ${message} (${detail})`);
    return 0;
  } catch (e) {
    if (!(e instanceof BadgeError)) throw e;
    error(e.message);
    return 1;
  }
}

if (isProgram(import.meta.url, process.argv[1])) process.exitCode = main();
