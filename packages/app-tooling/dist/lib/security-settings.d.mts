#!/usr/bin/env node
import { EFFORTS, type Effort, type Provider } from './llm.mts';
export { EFFORTS };
/** The names of the scanner jobs. */
export type JobName = 'dependencies' | 'code' | 'policy' | 'sbom' | 'bundle' | 'mobile' | 'binaries' | 'review' | 'review-codebase';
/** The tunables of each job that has any, as resolved. */
export interface SecurityOptions {
    code: {
        rules: string[];
    };
    bundle: {
        platforms: string[];
        hosts: string[];
        cleartextHosts: string[];
    };
    binaries: {
        androidPermissions: string[];
        exportedComponents: string[];
        atsExceptionDomains: string[];
    };
    review: {
        maxDiffBytes: number;
    };
    'review-codebase': {
        limit: number;
        verify: boolean;
    };
}
/** Who both LLM jobs ask, and how hard. */
export interface LlmSettings {
    /** Empty until a repository configures one. */
    provider: Provider | '';
    model: string;
    effort: Effort;
}
/** Every setting, resolved. */
export interface SecuritySettings {
    enabled: boolean;
    jobs: Record<JobName, boolean>;
    severity: string;
    failOn: string[];
    options: SecurityOptions;
    llm: LlmSettings;
}
/** security-settings.json as far as it is read, before any value is checked. */
export interface SecurityPolicy {
    enabled?: unknown;
    severity?: string;
    failOn?: string | string[];
    jobs?: Record<string, {
        enabled?: unknown;
        [option: string]: unknown;
    } | undefined>;
    llm?: Record<string, unknown>;
}
/** The type of one setting and what it is when nothing sets it. */
export type OptionSpec = {
    type: 'bool' | 'int' | 'string';
    default?: unknown;
} | {
    type: 'list';
    of?: readonly string[];
    default?: unknown;
} | {
    type: 'enum';
    of: readonly string[];
    default?: unknown;
};
/** A checked value of one setting. */
export type SettingValue = boolean | number | string | string[];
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
    jobs: Record<JobName, boolean>;
};
export declare const OPTIONS: {
    code: {
        rules: {
            type: "list";
            default: never[];
        };
    };
    bundle: {
        platforms: {
            type: "list";
            of: string[];
            default: string[];
        };
        hosts: {
            type: "list";
            default: never[];
        };
        cleartextHosts: {
            type: "list";
            default: string[];
        };
    };
    binaries: {
        androidPermissions: {
            type: "list";
            default: never[];
        };
        exportedComponents: {
            type: "list";
            default: never[];
        };
        atsExceptionDomains: {
            type: "list";
            default: never[];
        };
    };
    review: {
        maxDiffBytes: {
            type: "int";
            default: number;
        };
    };
    'review-codebase': {
        limit: {
            type: "int";
            default: number;
        };
        verify: {
            type: "bool";
            default: boolean;
        };
    };
};
/** The provider, model and effort both LLM jobs use, and their environment twins. */
export declare const LLM: {
    provider: {
        type: "enum";
        of: string[];
        default: string;
    };
    model: {
        type: "string";
        default: string;
    };
    effort: {
        type: "enum";
        of: readonly Effort[];
        default: string;
    };
};
/** `androidPermissions` -> `ANDROID_PERMISSIONS`, `review-codebase` -> `REVIEW_CODEBASE`. */
export declare const snake: (key: string) => string;
export declare const parseBoolean: (value: unknown, source: string) => boolean;
/** One value of a schema entry, from the environment's string or the file's JSON. */
export declare const parseTyped: (spec: OptionSpec, value: unknown, source: string) => SettingValue;
/** Settings from a parsed policy object and an environment. */
export declare const resolve: (policy?: SecurityPolicy, env?: NodeJS.ProcessEnv) => SecuritySettings;
/** Settings from the policy file on disk; a missing file is the defaults. */
export declare const load: (file?: string, env?: NodeJS.ProcessEnv) => SecuritySettings;
/**
 * The step outputs check-security.yml gates on, as `[name, value]` pairs in the
 * order they are published: the three fixed ones, then one per job.
 */
export declare function outputRows(settings: Pick<SecuritySettings, 'enabled' | 'severity' | 'failOn' | 'jobs'>): [name: string, value: boolean | string][];
/** Command-line entry; returns the exit code. */
export declare function main(argv?: string[], { log, error, env, }?: {
    log?: (line: string) => void;
    error?: (line: string) => void;
    env?: NodeJS.ProcessEnv;
}): number;
