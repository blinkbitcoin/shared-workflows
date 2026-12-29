#!/usr/bin/env node
import { type SarifFinding } from './security-sarif.mts';
import { type SecurityOptions } from './security-settings.mts';
export declare const DANGEROUS_PERMISSIONS: Set<string>;
/** One element of an `aapt2 dump xmltree` listing. */
export interface XmlElement {
    name: string;
    attrs: Record<string, string | undefined>;
    children: XmlElement[];
    /** The indentation it was read at. */
    depth?: number;
}
/** The allowlists of jobs.binaries. */
export type BinaryOptions = SecurityOptions['binaries'];
/** One domain's exception in App Transport Security. */
interface AtsException {
    NSExceptionAllowsInsecureHTTPLoads?: boolean;
    NSTemporaryExceptionAllowsInsecureHTTPLoads?: boolean;
    NSExceptionMinimumTLSVersion?: string;
    NSTemporaryExceptionMinimumTLSVersion?: string;
}
/** What an Info.plist holds that is checked. */
export interface InfoPlist {
    NSAppTransportSecurity?: {
        NSAllowsArbitraryLoads?: boolean;
        NSAllowsArbitraryLoadsInWebContent?: boolean;
        NSAllowsArbitraryLoadsForMedia?: boolean;
        NSExceptionDomains?: Record<string, AtsException>;
    };
}
/** What a provisioning profile's entitlements hold that is checked. */
export interface Entitlements {
    'get-task-allow'?: boolean;
}
/** The `--flag value` pairs this program takes. */
export interface BinaryArguments {
    notes: string[];
    androidManifest?: string;
    androidNsc?: string;
    androidSigner?: string;
    androidFile?: string;
    iosInfo?: string;
    iosEntitlements?: string;
    iosFile?: string;
}
/** An attribute's value from its aapt2 spelling: `"x" (Raw: "x")`, `true`, `@0x7f..`, `0x00000002`. */
export declare const attributeValue: (raw: string) => string;
/**
 * The element tree of an `aapt2 dump xmltree` listing: `{name, attrs, children}`.
 * Nesting is the indentation, which is the only structure the format has.
 */
export declare const parseXmlTree: (text: string) => XmlElement;
/** Every element named `name` anywhere under `node`. */
export declare const findAll: (node: XmlElement, name: string) => XmlElement[];
/** Findings from the APK's manifest, its network security config and its signature. */
export declare const androidFindings: ({ manifest, nsc, signer, file, options, }: {
    manifest: XmlElement;
    nsc?: XmlElement | null;
    signer?: string | null;
    file: string;
    options: BinaryOptions;
}) => SarifFinding[];
/** Findings from the IPA's Info.plist and its provisioning profile's entitlements. */
export declare const iosFindings: ({ info, entitlements, file, options, }: {
    info?: InfoPlist | null;
    entitlements?: Entitlements | null;
    file: string;
    options: BinaryOptions;
}) => SarifFinding[];
/** Parses `--flag value` pairs; `--note` may repeat. */
export declare const parseArgs: (argv: readonly string[]) => BinaryArguments;
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, env, read, }?: {
    log?: (line: string) => void;
    error?: (line: string) => void;
    env?: NodeJS.ProcessEnv;
    read?: (file: string, encoding: 'utf8') => string;
}): number;
export {};
