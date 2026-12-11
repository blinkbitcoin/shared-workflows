import type { A11yOptions } from './oxlint-a11y.mjs';

export type RuleSetting = 'off' | 'warn' | 'error' | ['off' | 'warn' | 'error', ...unknown[]];

export interface OxlintPresetOptions {
  ignores?: string[];
  /** false for a bare React Native app: no eslint-plugin-expo, and none of Expo's rules. */
  stack?: 'expo' | 'bare';
  /** This app's rules, merged over the preset's: the app's setting for a rule wins. */
  rules?: Record<string, RuleSetting>;
  /** This app's overrides, appended after the preset's TypeScript override. */
  overrides?: { files: string[]; rules: Record<string, RuleSetting> }[];
  /**
   * This app's components for a11y/accessible-name: each list is added to the rule's
   * React Native defaults, and `imageModules` and `ignore` replace theirs. `false`
   * leaves the plugin and the rule out.
   */
  a11y?: false | Partial<A11yOptions>;
}

export interface OxlintPresetConfig {
  plugins: string[];
  jsPlugins: string[];
  categories: Record<string, 'off' | 'warn' | 'error'>;
  ignorePatterns: string[];
  rules: Record<string, RuleSetting>;
  overrides: { files: string[]; rules: Record<string, RuleSetting> }[];
}

export const IGNORES: string[];
export const RULES: Record<string, RuleSetting>;
export const TYPESCRIPT_RULES: Record<string, RuleSetting>;
export const TYPESCRIPT_FILES: string[];
export const ESLINT_RULES_NOT_CARRIED: Record<string, string>;
export const A11Y_DEFAULT_OPTIONS: A11yOptions;
export const A11Y_PLUGIN: string;
export const A11Y_RULE: 'a11y/accessible-name';
export function createOxlintConfig(options?: OxlintPresetOptions): OxlintPresetConfig;
