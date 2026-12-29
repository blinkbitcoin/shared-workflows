// The oxlint configuration for an Expo app of this family. oxlint owns ONLY
// the React and Expo semantic rules (the React hooks rules, the React
// Compiler's rules, and Expo's environment-variable rules) plus the handful of
// generic rules Expo's ESLint preset enabled that Biome has no rule for; Biome
// owns formatting, import order and the rest of generic lint. Nothing is
// enabled in both: oxlint's default `correctness` category is switched off, so
// only the rules listed here run.
//
// The rule set is what the template's ESLint configuration (eslint-config-expo
// with every rule Biome owns switched off) enabled, carried rule for rule;
// ESLINT_RULES_NOT_CARRIED names each rule it does not carry and why, and the preset's test
// holds the two lists to the template's own `eslint --print-config` output.
//
// On top of that set, one rule of this package's own, not ESLint's:
// a11y/accessible-name (presets/oxlint-a11y.mts), which Biome has no rule for.
// The app passes its own components through the `a11y` option, or turns the
// rule off with `a11y: false`.
//
// oxlint and eslint-plugin-expo are peer dependencies: the app installs them,
// and oxlint resolves eslint-plugin-expo by name from the app's configuration
// file. The a11y plugin is this package's own file, so it is named by its
// absolute path here, and oxlint loads it from wherever the package is
// installed, whatever the app's node_modules hold. Nothing of oxlint's is
// imported, so the app's oxlint.config.mts wraps the result in oxlint's own
// defineConfig.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
export type OxlintPlugin =
  | 'eslint'
  | 'react'
  | 'unicorn'
  | 'typescript'
  | 'oxc'
  | 'import'
  | 'jsdoc'
  | 'jest'
  | 'vitest'
  | 'jsx-a11y'
  | 'nextjs'
  | 'react-perf'
  | 'promise'
  | 'node'
  | 'vue';

export interface OxlintPresetConfig {
  plugins: OxlintPlugin[];
  jsPlugins: string[];
  categories: Record<string, 'off' | 'warn' | 'error'>;
  ignorePatterns: string[];
  rules: Record<string, RuleSetting>;
  overrides: Override[];
}

/** Paths no oxlint run reads: build output, other checkouts, fixtures. */
export const IGNORES: string[] = [
  'ios/**',
  'android/**',
  '.expo/**',
  'dist/**',
  'coverage/**',
  'vendor/bundle/**', // Ruby gems installed by `bundle install` (fastlane, cocoapods)
  '.workflows/**', // shared-workflows, checked out by CI into the workspace
  '.claude/worktrees/**', // other checkouts of this repository
  'rules/**', // Semgrep fixtures: deliberately vulnerable code, scanned by semgrep --test, not oxlint
];

/**
 * The rules for every file. The levels are Expo's: a warning fails the commit
 * hook and the lint gate alike (`--deny-warnings`), so the split only says how
 * sure Expo is.
 */
export const RULES: Record<string, RuleSetting> = {
  // React's hooks rules and the React Compiler's rules (eslint-plugin-react-hooks 7).
  // Biome's useExhaustiveDependencies and useHookAtTopLevel are off in the Biome
  // base, so these are the only copies.
  'react/rules-of-hooks': 'error',
  'react/exhaustive-deps': 'warn',
  'react/error-boundaries': 'error',
  'react/globals': 'error',
  'react/immutability': 'error',
  'react/incompatible-library': 'warn',
  'react/preserve-manual-memoization': 'error',
  'react/purity': 'error',
  'react/refs': 'error',
  'react/set-state-in-effect': 'error',
  'react/set-state-in-render': 'error',
  'react/static-components': 'error',
  'react/unsupported-syntax': 'warn',
  'react/use-memo': 'error',

  // eslint-plugin-react, as eslint-config-expo enables it.
  'react/display-name': 'error',
  'react/jsx-no-undef': 'error',
  'react/no-direct-mutation-state': 'error',
  'react/no-find-dom-node': 'error',
  'react/no-is-mounted': 'error',
  'react/no-string-refs': 'error',
  'react/no-this-in-sfc': 'warn',
  'react/no-unescaped-entities': 'error',
  // The JSX unknown-attribute check (class versus className). Biome's
  // correctness/noUnknownProperty validates CSS property names only and cannot
  // fire on JSX, so there is no overlap.
  'react/no-unknown-property': 'warn',

  // Expo's own rules, through eslint-plugin-expo as an oxlint JS plugin.
  'expo/no-dynamic-env-var': 'error',
  'expo/no-env-var-destructuring': 'error',
  'expo/use-dom-exports': 'error',

  // eslint-plugin-import, as eslint-config-expo enables it.
  'import/namespace': 'error',
  'import/no-named-as-default': 'warn',
  'import/no-named-as-default-member': 'warn',

  // ESLint's core rules that eslint-config-expo enables and Biome has no rule for.
  'no-empty-character-class': 'warn',
  'no-extend-native': 'warn',
  'no-extra-bind': 'warn',
  'no-unused-expressions': ['warn', { allowShortCircuit: true, enforceForJSX: true }],
  'no-var': 'error',
  'unicode-bom': ['warn', 'never'],
};

/** The TypeScript rules, which eslint-config-expo applies to TypeScript files only. */
export const TYPESCRIPT_RULES: Record<string, RuleSetting> = {
  'typescript/array-type': ['warn', { default: 'array' }],
  'typescript/consistent-type-assertions': ['warn', { assertionStyle: 'as', objectLiteralTypeAssertions: 'allow' }],
  // A require() of an asset Metro bundles is how React Native loads one.
  'typescript/no-require-imports': [
    'warn',
    {
      allow: [
        '\\.(aac|aiff|avif|bmp|caf|db|gif|heic|html|jpeg|jpg|json|m4a|m4v|mov|mp3|mp4|mpeg|mpg|otf|pdf|png|psd|svg|ttf|wav|webm|webp|xml|yaml|yml|zip)$',
      ],
    },
  ],
};

/** The files TYPESCRIPT_RULES apply to. */
export const TYPESCRIPT_FILES: string[] = ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'];

/**
 * The rules the template's ESLint configuration enabled that this preset does
 * not carry, each with the reason. Every other rule it enabled is carried
 * under oxlint's name for it (react-hooks/x is react/x, @typescript-eslint/x
 * is typescript/x).
 */
export const ESLINT_RULES_NOT_CARRIED: Record<string, string> = {
  'import/no-unresolved': 'oxlint has no such rule; `tsc` reports an import it cannot resolve',
  'import/export': 'experimental in oxlint (nursery); `tsc` reports a duplicate export',
  'react/jsx-uses-react': "only marks React as used for ESLint's no-unused-vars; the JSX transform needs no import",
  'react/jsx-uses-vars':
    "only marks JSX names as used for ESLint's no-unused-vars; Biome's noUnusedVariables reads JSX itself",
  'react/no-deprecated': 'type-aware in oxlint (needs oxlint-tsgolint), which the lint gate does not run',
  'react/require-render-return': 'experimental in oxlint (nursery), and only about class components',
  'react-hooks/config': "validates the React Compiler's own options; no app of the family configures the compiler",
  'react-hooks/gating': "validates the React Compiler's gating option; no app of the family configures the compiler",
};

/** The a11y plugin, by its path in the installed package: oxlint loads a path as it is. */
export const A11Y_PLUGIN: string = fileURLToPath(
  new URL(`./oxlint-a11y${path.extname(import.meta.url)}`, import.meta.url),
);

/** The rule the a11y plugin carries, as the preset turns it on. */
export const A11Y_RULE = 'a11y/accessible-name' as const;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Throws a TypeError naming what is wrong with the app's `rules` and `overrides`. */
function validateAppRules(rules: unknown, overrides: unknown): asserts overrides is Override[] {
  if (!isObject(rules)) throw new TypeError('createOxlintConfig: `rules` must be an object of rule name to setting');
  if (!Array.isArray(overrides))
    throw new TypeError('createOxlintConfig: `overrides` must be an array of { files, rules }');
  overrides.forEach((override, index) => {
    if (!isObject(override))
      throw new TypeError(`createOxlintConfig: overrides[${index}] must be an object with \`files\` and \`rules\``);
    if (!Array.isArray(override.files))
      throw new TypeError(`createOxlintConfig: overrides[${index}].files must be an array of glob patterns`);
    if (!isObject(override.rules))
      throw new TypeError(`createOxlintConfig: overrides[${index}].rules must be an object of rule name to setting`);
  });
}

type A11yKey = keyof A11yOptions;
const A11Y_PATTERNS = (Object.keys(A11Y_DEFAULT_OPTIONS) as A11yKey[]).filter(
  (key) => typeof A11Y_DEFAULT_OPTIONS[key] === 'string',
);

/**
 * Throws a TypeError naming what is wrong with the app's `a11y`. With
 * `a11y: false` the plugin is left out, so a `rules` or `overrides` entry that
 * still names its rule (an override kept from adopting it file by file) stops
 * oxlint on every file with "Plugin 'a11y' not found": that entry is named.
 */
function validateA11y(
  a11y: unknown,
  rules: Record<string, RuleSetting>,
  overrides: Override[],
): asserts a11y is false | Partial<A11yOptions> {
  if (a11y === false) {
    const leftovers = [rules, ...overrides.map((override) => override.rules)];
    const index = leftovers.findIndex((entry) => Object.hasOwn(entry, A11Y_RULE));
    if (index === -1) return;
    const where = index === 0 ? 'rules' : `overrides[${index - 1}].rules`;
    throw new TypeError(
      `createOxlintConfig: ${where}['${A11Y_RULE}'] names a rule that a11y: false leaves out (oxlint stops with "Plugin 'a11y' not found"): remove the entry`,
    );
  }
  if (!isObject(a11y))
    throw new TypeError('createOxlintConfig: `a11y` must be false or an object of a11y/accessible-name options');
  for (const [key, value] of Object.entries(a11y)) {
    if (!Object.hasOwn(A11Y_DEFAULT_OPTIONS, key)) {
      throw new TypeError(
        `createOxlintConfig: a11y.${key} is not an a11y/accessible-name option (${Object.keys(A11Y_DEFAULT_OPTIONS).join(', ')})`,
      );
    }
    if (A11Y_PATTERNS.includes(key as A11yKey)) {
      if (typeof value !== 'string')
        throw new TypeError(`createOxlintConfig: a11y.${key} must be a regular expression, as a string`);
      try {
        RegExp(value);
      } catch (error) {
        throw new TypeError(
          `createOxlintConfig: a11y.${key} is not a regular expression: ${(error as Error).message}`,
          {
            cause: error,
          },
        );
      }
    } else if (!Array.isArray(value) || !value.every((name) => typeof name === 'string')) {
      throw new TypeError(`createOxlintConfig: a11y.${key} must be an array of names`);
    }
  }
}

/**
 * The rule's options for the app's `a11y`: each list the app names is added
 * to the default list, the two patterns replace theirs. An app that names
 * nothing gets the rule with its defaults.
 */
function a11yRule(a11y: Partial<A11yOptions>): RuleSetting {
  if (Object.keys(a11y).length === 0) return 'error';
  const options = Object.fromEntries(
    (Object.entries(a11y) as [A11yKey, string | string[]][]).map(([key, value]) => [
      key,
      A11Y_PATTERNS.includes(key)
        ? value
        : [...new Set([...(A11Y_DEFAULT_OPTIONS[key] as string[]), ...(value as string[])])],
    ]),
  );
  return ['error', options];
}

/**
 * The effective oxlint configuration: the preset's, with the app's options
 * (OxlintPresetOptions, each described there) applied over it.
 */
export function createOxlintConfig({
  ignores = [],
  stack = 'expo',
  rules = {},
  overrides = [],
  a11y = {},
}: OxlintPresetOptions = {}): OxlintPresetConfig {
  validateAppRules(rules, overrides);
  validateA11y(a11y, rules, overrides);
  const expo = stack === 'expo';
  const presetRules = expo
    ? RULES
    : Object.fromEntries(Object.entries(RULES).filter(([name]) => !name.startsWith('expo/')));
  const a11yRules: Record<string, RuleSetting> = a11y === false ? {} : { [A11Y_RULE]: a11yRule(a11y) };
  return {
    plugins: ['import', 'react', 'typescript'],
    jsPlugins: [...(expo ? ['eslint-plugin-expo'] : []), ...(a11y === false ? [] : [A11Y_PLUGIN])],
    categories: { correctness: 'off' },
    ignorePatterns: [...IGNORES, ...ignores],
    rules: { ...presetRules, ...a11yRules, ...rules },
    overrides: [
      { files: TYPESCRIPT_FILES, rules: TYPESCRIPT_RULES },
      ...overrides.map((override) => ({ files: [...override.files], rules: { ...override.rules } })),
    ],
  };
}
