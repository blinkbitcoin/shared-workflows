#!/usr/bin/env node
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
export declare const skipped: (tool: any, reason: any) => {
    $schema: string;
    version: string;
    runs: any[];
};
export declare const fromFindings: (tool: any, findings: any) => {
    $schema: string;
    version: string;
    runs: any[];
};
/** A clean run that still has something to say, such as how much it looked at. */
export declare const noted: (tool: any, text: any) => {
    $schema: string;
    version: string;
    runs: any[];
};
/** The clean run for a CycloneDX bill; throws when the bill is not one, or lists nothing. */
export declare const fromBom: (tool: any, bom: any) => {
    $schema: string;
    version: string;
    runs: any[];
};
/** One `verb<TAB>rule<TAB>file[:line]<TAB>message` line, or null when it is not a finding. */
export declare const parseLine: (line: any) => {
    ruleId: any;
    file: any;
    line: number;
    severity: any;
    message: any;
} | null;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, stdin }?: {
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
    stdin?: number | undefined;
}): 0 | 1 | 2;
