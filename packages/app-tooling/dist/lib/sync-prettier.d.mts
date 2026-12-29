import { sourceFiles } from './sync-removal.mts';
/**
 * The names Prettier reads a configuration from (prettier.io/docs/configuration):
 * .prettierrc, as JSON or YAML, and its other forms, then prettier.config.*.
 * React Native's own template writes .prettierrc.js.
 */
export declare const PRETTIER_CONFIGURATIONS: string[];
/** Prettier's ignore file: no copy of the formatting options, but nothing reads it once Prettier is gone. */
export declare const PRETTIER_IGNORE_FILES: string[];
/** Whether `name` is a package only Prettier uses. */
export declare function isPrettierOnly(name: any): any;
/** Prettier, as lib/sync-removal.mjs reads a tool. Only `prettier` itself is a package other code imports. */
export declare const PRETTIER: {
    command: string;
    configurations: string[];
    ignoreFiles: string[];
    configKey: string;
    isOnly: typeof isPrettierOnly;
    mayBeImported: (name: any) => boolean;
};
/** What to remove of Prettier (removalPlan): its files, packages, the ones that stay, its scripts and the prettier key. */
export declare function prettierPlan(pkg: any, root: any, io: any, list?: typeof sourceFiles): {
    files: any[];
    packages: {
        name: string;
        field: string;
    }[];
    kept: {
        name: string;
        files: any;
    }[];
    scripts: {
        name: string;
        have: unknown;
        want: any;
    }[];
    configKey: boolean;
};
/** `pkg` without the packages `plan.packages` names, and without its prettier key when the plan found one. */
export declare function withoutPrettier(pkg: any, plan: any): any;
