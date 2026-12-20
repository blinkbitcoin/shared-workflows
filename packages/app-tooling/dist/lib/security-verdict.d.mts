#!/usr/bin/env node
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
export declare const ORDER: string[];
/** The only engine classes failOn may legitimately name - derived from ENGINE_OF, not a second list to drift. */
export declare const ENGINE_CLASSES: string[];
/** GitHub's numeric scale first (result, then its rule), the SARIF level last. */
export declare const severityOf: (result: any, rule: any) => any;
/** Counts, the highest severity seen, which jobs skipped, every finding, and how many were suppressed. */
export declare const summarize: (entries: any) => {
    counts: {
        critical: number;
        high: number;
        medium: number;
        low: number;
    };
    highest: string;
    skipped: any[];
    findings: {
        job: any;
        severity: any;
        ruleId: any;
        message: any;
        file: any;
        line: any;
    }[];
    suppressed: number;
};
/**
 * One `::error` or `::warning` workflow command for a finding, which the runner
 * shows on the pull request's diff. Code scanning no longer does that on a pull
 * request - check-security.yml uploads from the default branch only - so this
 * is where a finding meets the change that introduced it.
 */
export declare const annotation: (level: any, finding: any) => string;
/** The verdict, its exit code, the lines to print and the annotations for CI. */
export declare const verdict: ({ entries, severity, failOn }: {
    entries: any;
    failOn: any;
    severity: any;
}) => {
    verdict: string;
    highest: string;
    counts: {
        critical: number;
        high: number;
        medium: number;
        low: number;
    };
    suppressed: number;
    canBlock: boolean;
    lines: any;
    annotations: string[];
    exitCode: number;
};
/** The file the badge reads, next to the SARIF it summarises. */
export declare const VERDICT_FILE = "verdict.json";
declare const writeVerdictFile: (dir: any, outcome: any) => void;
declare const read: (dir: any) => {
    job: string;
    document: any;
}[];
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, env, readEntries, writeVerdict, }?: {
    env?: NodeJS.ProcessEnv | undefined;
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
    readEntries?: typeof read | undefined;
    writeVerdict?: typeof writeVerdictFile | undefined;
}): number;
export {};
