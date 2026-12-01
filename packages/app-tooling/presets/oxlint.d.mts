export type RuleSetting = 'off' | 'warn' | 'error' | ['off' | 'warn' | 'error', ...unknown[]];

export interface OxlintPresetOptions {
  ignores?: string[];
  /** false for a bare React Native app: no eslint-plugin-expo, and none of Expo's rules. */
  stack?: 'expo' | 'bare';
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
export function createOxlintConfig(options?: OxlintPresetOptions): OxlintPresetConfig;
