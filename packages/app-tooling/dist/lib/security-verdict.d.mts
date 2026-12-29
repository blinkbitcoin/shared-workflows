#!/usr/bin/env node
import type { SarifLog, SarifResult, SarifRule } from './security-sarif.mts';
/** Which engine class each job belongs to. failOn names classes, not jobs. */
export declare const ENGINE_OF: {
    dependencies: string;
    code: string;
    policy: string;
    sbom: string;
    bundle: string;
    mobile: string;
    binaries: string;
    review: string;
    'review-codebase': string;
};
/** How bad a finding is. */
export type FindingSeverity = 'low' | 'medium' | 'high' | 'critical';
/** One scanner's SARIF file, named for its job. */
export interface VerdictEntry {
    job: string;
    document: SarifLog;
}
/** One finding as the verdict reports it. */
export interface VerdictFinding {
    job: string;
    severity: FindingSeverity;
    ruleId: string;
    message: string;
    file?: string;
    line?: number;
}
/** What the SARIF files add up to. */
export interface VerdictSummary {
    counts: Record<FindingSeverity, number>;
    highest: FindingSeverity | 'none';
    skipped: string[];
    findings: VerdictFinding[];
    suppressed: number;
}
/** The answer of one run of the gate. */
export interface Verdict {
    verdict: 'fail' | 'informational' | 'skipped' | 'pass';
    highest: VerdictSummary['highest'];
    counts: VerdictSummary['counts'];
    suppressed: number;
    canBlock: boolean;
    lines: string[];
    annotations: string[];
    exitCode: number;
}
export declare const ORDER: FindingSeverity[];
/** The only engine classes failOn may legitimately name - derived from ENGINE_OF, not a second list to drift. */
export declare const ENGINE_CLASSES: string[];
/** GitHub's numeric scale first (result, then its rule), the SARIF level last. */
export declare const severityOf: (result: SarifResult, rule?: SarifRule) => FindingSeverity;
/** Counts, the highest severity seen, which jobs skipped, every finding, and how many were suppressed. */
export declare const summarize: (entries: readonly VerdictEntry[]) => VerdictSummary;
/**
 * One `::error` or `::warning` workflow command for a finding, which the runner
 * shows on the pull request's diff. Code scanning no longer does that on a pull
 * request - check-security.yml uploads from the default branch only - so this
 * is where a finding meets the change that introduced it.
 */
export declare const annotation: (level: 'error' | 'warning', finding: Pick<VerdictFinding, 'severity' | 'ruleId' | 'message' | 'file' | 'line'>) => string;
/** The verdict, its exit code, the lines to print and the annotations for CI. */
export declare const verdict: ({ entries, severity, failOn, }: {
    entries: readonly VerdictEntry[];
    severity: string;
    failOn: readonly string[];
}) => Verdict;
/** The file the badge reads, next to the SARIF it summarises. */
export declare const VERDICT_FILE = "verdict.json";
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, env, readEntries, writeVerdict, }?: {
    log?: (line: string) => void;
    error?: (line: string) => void;
    env?: NodeJS.ProcessEnv;
    readEntries?: (dir: string) => VerdictEntry[];
    writeVerdict?: (dir: string, outcome: Verdict) => void;
}): number;
