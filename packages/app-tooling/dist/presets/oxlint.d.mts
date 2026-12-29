import { DEFAULT_OPTIONS as A11Y_DEFAULT_OPTIONS, type A11yOptions } from './oxlint-a11y.mts';
export { A11Y_DEFAULT_OPTIONS };
/** A rule's level, alone or with its options. */
export type RuleSetting = 'off' | 'warn' | 'error' | ['off' | 'warn' | 'error', ...unknown[]];
/** A set of rules that applies to the files its globs match. */
export interface Override {
    files: string[];
    rules: Record<string, RuleSetting>;
}
export interface OxlintPresetOptions {
    /** Appended to the generic ignores (generated code, say). */
    ignores?: string[];
    /**
     * The app's native stack: a bare React Native app gets no eslint-plugin-expo,
     * so none of Expo's rules, and nothing to install for them.
     */
    stack?: 'expo' | 'bare';
    /** This app's rules, merged over the preset's: the app's setting for a rule wins. */
    rules?: Record<string, RuleSetting>;
    /** This app's overrides, appended after the preset's TypeScript override, so they win where they overlap. */
    overrides?: Override[];
    /**
     * This app's components for a11y/accessible-name: each list is added to the
     * rule's React Native defaults (A11Y_DEFAULT_OPTIONS), and `imageModules` and
     * `ignore` replace theirs. `false` leaves the plugin and the rule out, and
     * then no `rules` or `overrides` entry may name it; to adopt the rule file
     * by file, turn it off for the files not yet done in an `overrides` entry
     * instead.
     */
    a11y?: false | Partial<A11yOptions>;
}
/** The configuration the preset returns, for the app's oxlint defineConfig. */
/** oxlint's own plugins, as its configuration type names them. */
export type OxlintPlugin = 'eslint' | 'react' | 'unicorn' | 'typescript' | 'oxc' | 'import' | 'jsdoc' | 'jest' | 'vitest' | 'jsx-a11y' | 'nextjs' | 'react-perf' | 'promise' | 'node' | 'vue';
export interface OxlintPresetConfig {
    plugins: OxlintPlugin[];
    jsPlugins: string[];
    categories: Record<string, 'off' | 'warn' | 'error'>;
    ignorePatterns: string[];
    rules: Record<string, RuleSetting>;
    overrides: Override[];
}
/** Paths no oxlint run reads: build output, other checkouts, fixtures. */
export declare const IGNORES: string[];
/**
 * The rules for every file. The levels are Expo's: a warning fails the commit
 * hook and the lint gate alike (`--deny-warnings`), so the split only says how
 * sure Expo is.
 */
export declare const RULES: Record<string, RuleSetting>;
/** The TypeScript rules, which eslint-config-expo applies to TypeScript files only. */
export declare const TYPESCRIPT_RULES: Record<string, RuleSetting>;
/** The files TYPESCRIPT_RULES apply to. */
export declare const TYPESCRIPT_FILES: string[];
/**
 * The rules the template's ESLint configuration enabled that this preset does
 * not carry, each with the reason. Every other rule it enabled is carried
 * under oxlint's name for it (react-hooks/x is react/x, @typescript-eslint/x
 * is typescript/x).
 */
export declare const ESLINT_RULES_NOT_CARRIED: Record<string, string>;
/** The a11y plugin, by its path in the installed package: oxlint loads a path as it is. */
export declare const A11Y_PLUGIN: string;
/** The rule the a11y plugin carries, as the preset turns it on. */
export declare const A11Y_RULE: 'a11y/accessible-name';
/**
 * The effective oxlint configuration: the preset's, with the app's options
 * (OxlintPresetOptions, each described there) applied over it.
 */
export declare function createOxlintConfig({ ignores, stack, rules, overrides, a11y, }?: OxlintPresetOptions): OxlintPresetConfig;
