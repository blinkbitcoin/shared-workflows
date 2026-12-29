#!/usr/bin/env node
// SARIF 2.1.0 documents for the security scanners. Two shapes matter:
//
//   skipped(tool, reason)  - nothing to scan. An empty run carrying a
//                            toolExecutionNotifications note and
//                            executionSuccessful: false, so a summary reads
//                            "skipped: reason" and never "clean".
//   fromFindings(tool, []) - a clean run. Empty results, but the invocation
//                            succeeded. The distinction is the whole point.
//
// A scanner that already speaks SARIF writes its own; this is for the ones
// that do not. Bash runners use the CLI:
//
//     node lib/security-sarif.mts skip osv-scanner "not installed"
//     printf 'FAIL\tid\tfile:12\tmessage\n' | node lib/security-sarif.mts lines checks
//
// A line's first field is ok or skip (not a finding), FAIL (high), warn
// (medium), or a severity outright: critical, high, medium or low.
import { readFileSync } from 'node:fs';
import { isProgram } from './is-program.mts';

/** One finding of a scanner that does not write SARIF itself. */
export interface SarifFinding {
  ruleId: string;
  file: string;
  line: number;
  severity: string;
  message: string;
}

/** A SARIF rule, as far as this family reads it. */
export interface SarifRule {
  id?: string;
  properties?: { 'security-severity'?: string | number };
}

/** A SARIF result, as far as this family reads it. */
export interface SarifResult {
  ruleId?: string;
  level?: string;
  message?: { text?: string };
  properties?: { 'security-severity'?: string | number };
  locations?: {
    physicalLocation?: { artifactLocation?: { uri?: string }; region?: { startLine?: number } };
  }[];
  suppressions?: unknown[];
}

/** A SARIF invocation: whether the scanner ran, and what it had to say. */
export interface SarifInvocation {
  executionSuccessful?: boolean;
  toolExecutionNotifications?: { level?: string; message?: { text?: string } }[];
}

/** One SARIF run. */
export interface SarifRun {
  tool?: { driver?: { name?: string; rules?: SarifRule[] } };
  results?: SarifResult[];
  invocations?: SarifInvocation[];
}

/** A SARIF log as it is read from a scanner's file: any member may be missing. */
export interface SarifLog {
  runs?: SarifRun[];
}

/** A SARIF log as this module writes it: one run, with its one invocation. */
export interface SarifReport {
  $schema: string;
  version: string;
  runs: [SarifRun & { tool: { driver: { name: string } }; results: SarifResult[]; invocations: [SarifInvocation] }];
}

/** A CycloneDX bill of materials, as far as `fromBom` reads it. */
export interface CycloneDxBom {
  bomFormat?: string;
  components?: unknown[];
}

export const LEVEL_OF = { critical: 'error', high: 'error', medium: 'warning', low: 'note' };
// The GitHub code-scanning scale: 9+ critical, 7 high, 4 medium, below that low.
export const SECURITY_SEVERITY_OF = { critical: '9.0', high: '7.0', medium: '4.0', low: '1.0' };
// FAIL and warn are the verify scripts' own words; a runner that knows a
// finding's weight better than pass/fail says it outright with a severity.
const SEVERITY_OF_VERB: Record<string, string> = {
  FAIL: 'high',
  warn: 'medium',
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  low: 'low',
};

const document = (run: SarifReport['runs'][0]): SarifReport => ({
  $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
  version: '2.1.0',
  runs: [run],
});

const driver = (tool: string) => ({ driver: { name: tool } });

export const skipped = (tool: string, reason: string): SarifReport =>
  document({
    tool: driver(tool),
    results: [],
    invocations: [
      {
        executionSuccessful: false,
        toolExecutionNotifications: [{ level: 'note', message: { text: `skipped: ${reason}` } }],
      },
    ],
  });

export const fromFindings = (tool: string, findings: readonly SarifFinding[]): SarifReport =>
  document({
    tool: driver(tool),
    invocations: [{ executionSuccessful: true }],
    results: findings.map((finding) => {
      const level = (LEVEL_OF as Record<string, string | undefined>)[finding.severity];
      if (!level) throw new Error(`unknown severity ${JSON.stringify(finding.severity)} for ${finding.ruleId}`);
      return {
        ruleId: finding.ruleId,
        level,
        message: { text: finding.message },
        properties: { 'security-severity': (SECURITY_SEVERITY_OF as Record<string, string>)[finding.severity] },
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri: finding.file },
              region: { startLine: finding.line },
            },
          },
        ],
      };
    }),
  });

/** A clean run that still has something to say, such as how much it looked at. */
export const noted = (tool: string, text: string): SarifReport => {
  const doc = fromFindings(tool, []);
  doc.runs[0].invocations[0].toolExecutionNotifications = [{ level: 'note', message: { text } }];
  return doc;
};

/** The clean run for a CycloneDX bill; throws when the bill is not one, or lists nothing. */
export const fromBom = (tool: string, bom: CycloneDxBom | null | undefined): SarifReport => {
  if (bom?.bomFormat !== 'CycloneDX') throw new Error('not a CycloneDX document');
  const count = Array.isArray(bom.components) ? bom.components.length : 0;
  if (count === 0) throw new Error('the bill lists no components');
  return noted(tool, `${count} components in the bill of materials`);
};

/** One `verb<TAB>rule<TAB>file[:line]<TAB>message` line, or null when it is not a finding. */
export const parseLine = (line: string): SarifFinding | null => {
  if (!line.trim()) return null;
  const [verb, ruleId, where = '', ...rest] = line.split('\t');
  if (verb === 'ok' || verb === 'skip') return null;
  const severity = Object.hasOwn(SEVERITY_OF_VERB, verb as string) ? SEVERITY_OF_VERB[verb as string] : undefined;
  if (!severity) throw new Error(`unknown verb ${JSON.stringify(verb)} in: ${line}`);
  const match = /^(.*):(\d+)$/.exec(where);
  return {
    ruleId: ruleId as string,
    file: match ? (match[1] as string) : where,
    line: match ? Number(match[2]) : 1,
    severity,
    message: rest.join('\t'),
  };
};

/** Command-line entry; returns the exit code. */
export function main(
  argv = process.argv.slice(2),
  {
    log = console.log,
    error = console.error,
    stdin = 0,
  }: { log?: (line: string) => void; error?: (line: string) => void; stdin?: number | string } = {},
): number {
  const [command, tool, ...rest] = argv;
  if (command === 'skip' && tool && rest.length) {
    log(JSON.stringify(skipped(tool, rest.join(' ')), null, 2));
    return 0;
  }
  if (command === 'bom' && tool && rest.length === 1) {
    try {
      log(JSON.stringify(fromBom(tool, JSON.parse(readFileSync(rest[0] as string, 'utf8')) as CycloneDxBom), null, 2));
      return 0;
    } catch (cause) {
      error(`${rest[0]}: ${(cause as Error).message}`);
      return 1;
    }
  }
  if (command === 'lines' && tool) {
    const findings = readFileSync(stdin, 'utf8')
      .split('\n')
      .map(parseLine)
      .filter((finding) => finding !== null);
    log(JSON.stringify(fromFindings(tool, findings), null, 2));
    return 0;
  }
  error('usage: security-sarif.mjs skip <tool> <reason> | lines <tool> < findings | bom <tool> <file>');
  return 2;
}

if (isProgram(import.meta.url, process.argv[1])) process.exitCode = main();
