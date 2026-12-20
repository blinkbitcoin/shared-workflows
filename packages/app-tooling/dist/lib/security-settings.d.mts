#!/usr/bin/env node
import { EFFORTS } from './llm.mjs';
export { EFFORTS };
export declare const SEVERITIES: string[];
export declare const PROVIDERS: string[];
/**
 * Built-in defaults. Every deterministic scanner is on; the two LLM engines
 * send source to a third party and cost money per run, so they stay off until
 * a repository opts in and configures a provider and a key.
 */
export declare const DEFAULTS: {
    enabled: boolean;
    severity: string;
    failOn: string[];
    jobs: {
        dependencies: boolean;
        code: boolean;
        policy: boolean;
        sbom: boolean;
        bundle: boolean;
        mobile: boolean;
        binaries: boolean;
        review: boolean;
        'review-codebase': boolean;
    };
};
export declare const OPTIONS: {
    code: {
        rules: {
            type: string;
            default: never[];
        };
    };
    bundle: {
        platforms: {
            type: string;
            of: string[];
            default: string[];
        };
        hosts: {
            type: string;
            default: never[];
        };
        cleartextHosts: {
            type: string;
            default: string[];
        };
    };
    binaries: {
        androidPermissions: {
            type: string;
            default: never[];
        };
        exportedComponents: {
            type: string;
            default: never[];
        };
        atsExceptionDomains: {
            type: string;
            default: never[];
        };
    };
    review: {
        maxDiffBytes: {
            type: string;
            default: number;
        };
    };
    'review-codebase': {
        limit: {
            type: string;
            default: number;
        };
        verify: {
            type: string;
            default: boolean;
        };
    };
};
/** The provider, model and effort both LLM jobs use, and their environment twins. */
export declare const LLM: {
    provider: {
        type: string;
        of: string[];
        default: string;
    };
    model: {
        type: string;
        default: string;
    };
    effort: {
        type: string;
        of: string[];
        default: string;
    };
};
/** `androidPermissions` -> `ANDROID_PERMISSIONS`, `review-codebase` -> `REVIEW_CODEBASE`. */
export declare const snake: (key: any) => any;
export declare const parseBoolean: (value: any, source: any) => boolean;
/** One value of a schema entry, from the environment's string or the file's JSON. */
export declare const parseTyped: (spec: any, value: any, source: any) => any;
/** Settings from a parsed policy object and an environment. */
export declare const resolve: (policy?: {}, env?: NodeJS.ProcessEnv) => {
    enabled: any;
    jobs: {
        [k: string]: any;
    };
    severity: any;
    failOn: any;
    options: {
        [k: string]: {
            [k: string]: any;
        };
    };
    llm: {
        [k: string]: any;
    };
};
/** Settings from the policy file on disk; a missing file is the defaults. */
export declare const load: (file?: string, env?: NodeJS.ProcessEnv) => {
    enabled: any;
    jobs: {
        [k: string]: any;
    };
    severity: any;
    failOn: any;
    options: {
        [k: string]: {
            [k: string]: any;
        };
    };
    llm: {
        [k: string]: any;
    };
};
/**
 * The step outputs check-security.yml gates on, as `[name, value]` pairs in the
 * order they are published: the three fixed ones, then one per job.
 */
export declare function outputRows(settings: any): any[][];
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, env }?: {
    env?: NodeJS.ProcessEnv | undefined;
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
}): 0 | 2;
