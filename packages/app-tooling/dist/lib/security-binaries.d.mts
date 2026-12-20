#!/usr/bin/env node
import { readFileSync } from 'node:fs';
export declare const DANGEROUS_PERMISSIONS: Set<string>;
/** An attribute's value from its aapt2 spelling: `"x" (Raw: "x")`, `true`, `@0x7f..`, `0x00000002`. */
export declare const attributeValue: (raw: any) => any;
/**
 * The element tree of an `aapt2 dump xmltree` listing: `{name, attrs, children}`.
 * Nesting is the indentation, which is the only structure the format has.
 */
export declare const parseXmlTree: (text: any) => {
    name: string;
    attrs: {};
    children: never[];
    depth: number;
};
/** Every element named `name` anywhere under `node`. */
export declare const findAll: (node: any, name: any) => any;
/** Findings from the APK's manifest, its network security config and its signature. */
export declare const androidFindings: ({ manifest, nsc, signer, file, options }: {
    file: any;
    manifest: any;
    nsc: any;
    options: any;
    signer: any;
}) => {
    ruleId: any;
    file: any;
    line: number;
    severity: any;
    message: any;
}[];
/** Findings from the IPA's Info.plist and its provisioning profile's entitlements. */
export declare const iosFindings: ({ info, entitlements, file, options }: {
    entitlements: any;
    file: any;
    info: any;
    options: any;
}) => {
    ruleId: any;
    file: any;
    line: number;
    severity: any;
    message: any;
}[];
/** Parses `--flag value` pairs; `--note` may repeat. */
export declare const parseArgs: (argv: any) => {
    notes: never[];
};
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, env, read }?: {
    env?: NodeJS.ProcessEnv | undefined;
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
    read?: typeof readFileSync | undefined;
}): 0 | 2;
