#!/usr/bin/env node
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
    properties?: {
        'security-severity'?: string | number;
    };
}
/** A SARIF result, as far as this family reads it. */
export interface SarifResult {
    ruleId?: string;
    level?: string;
    message?: {
        text?: string;
    };
    properties?: {
        'security-severity'?: string | number;
    };
    locations?: {
        physicalLocation?: {
            artifactLocation?: {
                uri?: string;
            };
            region?: {
                startLine?: number;
            };
        };
    }[];
    suppressions?: unknown[];
}
/** A SARIF invocation: whether the scanner ran, and what it had to say. */
export interface SarifInvocation {
    executionSuccessful?: boolean;
    toolExecutionNotifications?: {
        level?: string;
        message?: {
            text?: string;
        };
    }[];
}
/** One SARIF run. */
export interface SarifRun {
    tool?: {
        driver?: {
            name?: string;
            rules?: SarifRule[];
        };
    };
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
    runs: [SarifRun & {
        tool: {
            driver: {
                name: string;
            };
        };
        results: SarifResult[];
        invocations: [SarifInvocation];
    }];
}
/** A CycloneDX bill of materials, as far as `fromBom` reads it. */
export interface CycloneDxBom {
    bomFormat?: string;
    components?: unknown[];
}
export declare const LEVEL_OF: {
    critical: string;
    high: string;
    medium: string;
    low: string;
};
export declare const SECURITY_SEVERITY_OF: {
    critical: string;
    high: string;
    medium: string;
    low: string;
};
export declare const skipped: (tool: string, reason: string) => SarifReport;
export declare const fromFindings: (tool: string, findings: readonly SarifFinding[]) => SarifReport;
/** A clean run that still has something to say, such as how much it looked at. */
export declare const noted: (tool: string, text: string) => SarifReport;
/** The clean run for a CycloneDX bill; throws when the bill is not one, or lists nothing. */
export declare const fromBom: (tool: string, bom: CycloneDxBom | null | undefined) => SarifReport;
/** One `verb<TAB>rule<TAB>file[:line]<TAB>message` line, or null when it is not a finding. */
export declare const parseLine: (line: string) => SarifFinding | null;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, stdin, }?: {
    log?: (line: string) => void;
    error?: (line: string) => void;
    stdin?: number | string;
}): number;
