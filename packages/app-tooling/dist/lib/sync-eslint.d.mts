import { sourceFiles } from './sync-removal.mts';
/**
 * The names ESLint reads a configuration from: the flat ones, then the legacy
 * .eslintrc ones, which React Native's own template still writes.
 */
export declare const ESLINT_CONFIGURATIONS: string[];
/** ESLint's ignore file: no copy of the lint rules, but nothing reads it once ESLint is gone. */
export declare const ESLINT_IGNORE_FILES: string[];
/** Whether `name` is a package only ESLint uses. */
export declare function isEslintOnly(name: any): any;
/**
 * ESLint, as lib/sync-removal.mjs reads a tool. The ESLint-only packages other
 * code may also import: `globals` (a browser or worker script's environment),
 * and the TypeScript ESLint packages (a codegen or AST script's parser).
 */
export declare const ESLINT: {
    command: string;
    configurations: string[];
    ignoreFiles: string[];
    configKey: string;
    isOnly: typeof isEslintOnly;
    mayBeImported: (name: any) => any;
};
/** What to remove of ESLint (removalPlan): its files, packages, the ones that stay, its scripts and the eslintConfig key. */
export declare function eslintPlan(pkg: any, root: any, io: any, list?: typeof sourceFiles): {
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
/** `pkg` without the packages `plan.packages` names, and without its eslintConfig when the plan found one. */
export declare function withoutEslint(pkg: any, plan: any): any;
