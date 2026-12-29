import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Override, OxlintPresetOptions, RuleSetting } from '../../src/presets/oxlint.mts';
import { stubModules } from '../fixtures/stubs/register.mjs';

// oxlint is the app's; here its defineConfig is a stand-in that, like the real
// one, returns the configuration it is given.
stubModules({ oxlint: 'oxlint.mjs' });

const {
  A11Y_DEFAULT_OPTIONS,
  A11Y_PLUGIN,
  A11Y_RULE,
  createOxlintConfig,
  IGNORES,
  ESLINT_RULES_NOT_CARRIED,
  RULES,
  TYPESCRIPT_FILES,
  TYPESCRIPT_RULES,
} = await import('../../src/presets/oxlint.mts');
const { DEFAULT_OPTIONS } = await import('../../src/presets/oxlint-a11y.mts');
// Loaded by URL: an app's file, whose types are the app's to check.
const { default: future } = await import(new URL('../fixtures/template/oxlint/future.mts', import.meta.url).href);
// The template's file imports the preset by its package name, which resolves to
// the built copy under dist/; it is compared with that copy, the one an app runs.
const { createOxlintConfig: createBuiltOxlintConfig } = await import('@blinkbitcoin/app-tooling/presets/oxlint');

// What the template's ESLint configuration enabled before the switch: the
// rule names `eslint --print-config` printed for an app file, every rule Biome
// owns already switched off. The preset carries each of them or says why not.
const ESLINT_RULES = readFileSync(new URL('../fixtures/template/oxlint/eslint-rules.txt', import.meta.url), 'utf8')
  .split('\n')
  .filter(Boolean);

/** oxlint's name for an ESLint rule. */
const oxlintName = (rule: string) =>
  rule.replace(/^react-hooks\//, 'react/').replace(/^@typescript-eslint\//, 'typescript/');
const carried = new Set([...Object.keys(RULES), ...Object.keys(TYPESCRIPT_RULES)]);

test("the template's future oxlint.config.mts is the preset with the app's own ignores", () => {
  assert.deepStrictEqual(
    future,
    createBuiltOxlintConfig({ ignores: ['src/graphql/generated/**', 'src/i18n/locales/**/messages.ts'] }),
  );
});

test('every rule the ESLint configuration enabled is carried, or named with the reason it is not', () => {
  assert.equal(ESLINT_RULES.length, 46, 'the recorded ESLint rule list');
  for (const rule of ESLINT_RULES) {
    const isCarried = carried.has(oxlintName(rule));
    const reason = ESLINT_RULES_NOT_CARRIED[rule];
    assert.ok(
      isCarried !== Boolean(reason),
      `${rule}: ${isCarried ? 'carried and also listed as not carried' : 'neither carried nor explained'}`,
    );
  }
  for (const rule of Object.keys(ESLINT_RULES_NOT_CARRIED))
    assert.ok(ESLINT_RULES.includes(rule), `${rule} is not one ESLint enabled`);
});

test('nothing is enabled that the ESLint configuration did not enable, so Biome still owns the rest', () => {
  const enabled = new Set(ESLINT_RULES.map(oxlintName));
  for (const rule of carried) assert.ok(enabled.has(rule), `${rule} was not enabled under ESLint`);
  assert.deepEqual(createOxlintConfig().categories, { correctness: 'off' }, "oxlint's default category is off");
});

test('with no options the configuration is the generic one', () => {
  assert.deepStrictEqual(createOxlintConfig(), {
    plugins: ['import', 'react', 'typescript'],
    jsPlugins: ['eslint-plugin-expo', A11Y_PLUGIN],
    categories: { correctness: 'off' },
    ignorePatterns: IGNORES,
    rules: { ...RULES, [A11Y_RULE]: 'error' },
    overrides: [{ files: TYPESCRIPT_FILES, rules: TYPESCRIPT_RULES }],
  });
});

test("an app's ignores are appended to the generic ones, and none is negated", () => {
  const config = createOxlintConfig({ ignores: ['generated/**'] });
  assert.deepEqual(config.ignorePatterns, [...IGNORES, 'generated/**']);
  for (const glob of config.ignorePatterns) assert.ok(!glob.startsWith('!'), glob);
  for (const dir of ['.workflows', '.claude/worktrees']) assert.ok(IGNORES.includes(`${dir}/**`), dir);
});

test('every rule names a plugin the configuration loads, and the TypeScript rules apply to TypeScript files only', () => {
  const config = createOxlintConfig();
  for (const rule of carried) {
    const plugin = rule.includes('/') ? rule.split('/')[0] : null;
    if (plugin === 'expo') assert.ok(config.jsPlugins.includes('eslint-plugin-expo'), rule);
    else if (plugin === 'a11y') assert.ok(config.jsPlugins.includes(A11Y_PLUGIN), rule);
    else if (plugin) assert.ok((config.plugins as string[]).includes(plugin), rule);
  }
  for (const rule of Object.keys(RULES))
    assert.ok(!rule.startsWith('typescript/'), `${rule} would run on JavaScript files`);
  for (const rule of Object.keys(TYPESCRIPT_RULES)) assert.ok(rule.startsWith('typescript/'), rule);
  for (const glob of TYPESCRIPT_FILES) assert.match(glob, /^\*\*\/\*\.[mc]?tsx?$/);
});

test("a bare app's configuration is the same without eslint-plugin-expo and Expo's rules", () => {
  const bare = createOxlintConfig({ stack: 'bare' });
  const expo = createOxlintConfig();
  assert.deepEqual(bare.jsPlugins, [A11Y_PLUGIN]);
  const dropped = Object.keys(expo.rules).filter((name) => !(name in bare.rules));
  assert.deepEqual(dropped, ['expo/no-dynamic-env-var', 'expo/no-env-var-destructuring', 'expo/use-dom-exports']);
  assert.ok(Object.keys(bare.rules).every((name) => expo.rules[name] === bare.rules[name]));
  assert.deepEqual({ ...bare, jsPlugins: expo.jsPlugins, rules: expo.rules }, expo, 'nothing else differs');
});

test('with neither rules nor overrides the result is the preset as it was', () => {
  const config = createOxlintConfig();
  assert.deepStrictEqual(config.rules, { ...RULES, [A11Y_RULE]: 'error' });
  assert.deepStrictEqual(config.overrides, [{ files: TYPESCRIPT_FILES, rules: TYPESCRIPT_RULES }]);
  assert.deepStrictEqual(createOxlintConfig({ rules: {}, overrides: [] }), config);
});

test("an app's rule wins over the preset's, a new rule is added, and the other rules are untouched", () => {
  const { rules } = createOxlintConfig({ rules: { 'no-var': 'off', 'no-console': ['warn', { allow: ['error'] }] } });
  assert.equal(rules['no-var'], 'off');
  assert.deepStrictEqual(rules['no-console'], ['warn', { allow: ['error'] }]);
  const { 'no-var': _replaced, ...others } = RULES;
  for (const [name, setting] of Object.entries(others)) assert.deepStrictEqual(rules[name], setting, name);
  assert.equal(RULES['no-var'], 'error');
});

test("an app's overrides come after the preset's TypeScript override, which is unchanged", () => {
  const mine: Override = { files: ['**/*.test.tsx'], rules: { 'no-unused-expressions': 'off' } };
  const { overrides } = createOxlintConfig({ overrides: [mine] });
  assert.equal(overrides.length, 2);
  assert.deepStrictEqual(overrides[0], { files: TYPESCRIPT_FILES, rules: TYPESCRIPT_RULES });
  assert.deepStrictEqual(overrides[1], mine);
});

test('the options are not mutated, and the result shares nothing with them', () => {
  const rules: Record<string, RuleSetting> = { 'no-var': 'off' };
  const overrides: Override[] = [{ files: ['a/**'], rules: { 'no-var': 'off' } }];
  const before = structuredClone({ rules, overrides });
  const config = createOxlintConfig({ rules, overrides });
  assert.deepStrictEqual({ rules, overrides }, before);
  (config.overrides[1] as Override).files.push('b/**');
  (config.overrides[1] as Override).rules.x = 'off';
  assert.deepStrictEqual(overrides, before.overrides);
  assert.equal(RULES['no-var'], 'error');
});

test('options that are not what they should be throw a TypeError that names the problem', () => {
  const bad = (options: unknown, message: RegExp) =>
    assert.throws(() => createOxlintConfig(options as never), { name: 'TypeError', message });
  bad({ rules: null }, /`rules` must be an object/);
  bad({ rules: [] }, /`rules` must be an object/);
  bad({ rules: 'off' }, /`rules` must be an object/);
  bad({ overrides: {} }, /`overrides` must be an array/);
  bad({ overrides: [null] }, /overrides\[0\] must be an object/);
  bad({ overrides: [{ rules: {} }] }, /overrides\[0\]\.files must be an array/);
  bad({ overrides: [{ files: 'a', rules: {} }] }, /overrides\[0\]\.files must be an array/);
  bad({ overrides: [{ files: ['a'], rules: {} }, { files: ['a'] }] }, /overrides\[1\]\.rules must be an object/);
  bad({ overrides: [{ files: ['a'], rules: [] }] }, /overrides\[0\]\.rules must be an object/);
});

test('a bare app keeps no expo rule, and its own rules still apply', () => {
  const { rules } = createOxlintConfig({ stack: 'bare', rules: { 'no-var': 'off' } });
  assert.equal(rules['no-var'], 'off');
  assert.ok(!Object.keys(rules).some((name) => name.startsWith('expo/')));
});

// a11y/accessible-name: the one rule the preset carries that ESLint did not
// enable, from the package's own plugin (presets/oxlint-a11y.mts, whose own
// test runs it through oxlint).

test('the a11y rule is an error in both stacks, from the plugin at its path in the installed package', () => {
  for (const stack of ['expo', 'bare'] as const) {
    const config = createOxlintConfig({ stack });
    assert.equal(config.rules[A11Y_RULE], 'error', stack);
    assert.equal(config.jsPlugins.at(-1), A11Y_PLUGIN, stack);
  }
  assert.ok(path.isAbsolute(A11Y_PLUGIN), 'oxlint resolves a relative entry from the app, so the path is absolute');
  assert.equal(A11Y_PLUGIN, fileURLToPath(new URL('../../src/presets/oxlint-a11y.mts', import.meta.url)));
  assert.ok(existsSync(A11Y_PLUGIN));
  assert.ok(!(A11Y_RULE in RULES) && !ESLINT_RULES.includes(A11Y_RULE), 'not one of the rules carried from ESLint');
  assert.equal(A11Y_DEFAULT_OPTIONS, DEFAULT_OPTIONS);
});

test("an app's a11y lists are added to the defaults, once each, and its patterns replace theirs", () => {
  const { rules } = createOxlintConfig({
    a11y: {
      images: ['AppIcon', 'Icon'],
      namedComponents: ['Keypad'],
      labelFunctions: ['labelled'],
      ignore: '\\.stories\\.tsx$',
      imageModules: '',
    },
  });
  assert.deepStrictEqual(rules[A11Y_RULE], [
    'error',
    {
      images: [...DEFAULT_OPTIONS.images, 'AppIcon'],
      namedComponents: ['Keypad'],
      labelFunctions: ['labelled'],
      ignore: '\\.stories\\.tsx$',
      imageModules: '',
    },
  ]);
  assert.deepStrictEqual(
    createOxlintConfig({ a11y: {} }).rules[A11Y_RULE],
    'error',
    'no lists: the defaults, unchanged',
  );
});

test('a11y: false leaves the plugin and the rule out, in both stacks, and nothing else changes', () => {
  for (const stack of ['expo', 'bare'] as const) {
    const on = createOxlintConfig({ stack });
    const off = createOxlintConfig({ stack, a11y: false });
    assert.ok(!off.jsPlugins.includes(A11Y_PLUGIN), stack);
    assert.ok(!(A11Y_RULE in off.rules), stack);
    const { [A11Y_RULE]: _rule, ...rest } = on.rules;
    assert.deepStrictEqual({ ...off, jsPlugins: on.jsPlugins, rules: rest }, { ...on, rules: rest }, stack);
  }
});

test('a11y: false with the rule still named in rules or an override throws a TypeError that names the entry: oxlint would find no plugin for it', () => {
  const bad = (options: OxlintPresetOptions, message: RegExp) =>
    assert.throws(() => createOxlintConfig({ a11y: false, ...options }), { name: 'TypeError', message });
  bad(
    { rules: { [A11Y_RULE]: 'off' } },
    /^createOxlintConfig: rules\['a11y\/accessible-name'\] names a rule that a11y: false leaves out .*: remove the entry/,
  );
  bad(
    {
      overrides: [
        { files: ['src/**'], rules: {} },
        { files: ['src/legacy/**'], rules: { [A11Y_RULE]: 'off' } },
      ],
    },
    /^createOxlintConfig: overrides\[1\]\.rules\['a11y\/accessible-name'\] names a rule that a11y: false leaves out .*: remove the entry/,
  );
  assert.doesNotThrow(() =>
    createOxlintConfig({
      a11y: false,
      rules: { 'no-var': 'off' },
      overrides: [{ files: ['src/**'], rules: { 'no-var': 'off' } }],
    }),
  );
});

test('an app adopts the rule file by file through overrides, or sets it itself through rules', () => {
  const baseline: Override = { files: ['src/legacy/**'], rules: { [A11Y_RULE]: 'off' } };
  assert.deepStrictEqual(createOxlintConfig({ overrides: [baseline] }).overrides.at(-1), baseline);
  const own: RuleSetting = ['error', { images: ['Icon'] }];
  assert.deepStrictEqual(
    createOxlintConfig({ a11y: { images: ['AppIcon'] }, rules: { [A11Y_RULE]: own } }).rules[A11Y_RULE],
    own,
    "the app's rules win",
  );
});

test("the app's a11y lists are not mutated, and the rule's options share nothing with them or the defaults", () => {
  const a11y = { images: ['AppIcon'] };
  const config = createOxlintConfig({ a11y });
  (config.rules[A11Y_RULE] as [string, { images: string[] }])[1].images.push('More');
  assert.deepStrictEqual(a11y, { images: ['AppIcon'] });
  assert.deepStrictEqual(DEFAULT_OPTIONS.images, ['Image', 'Svg', 'Icon']);
});

test('an a11y option that is not what it should be throws a TypeError that names the problem', () => {
  const bad = (a11y: unknown, message: RegExp) =>
    assert.throws(() => createOxlintConfig({ a11y: a11y as never }), { name: 'TypeError', message });
  bad(true, /`a11y` must be false or an object/);
  bad(null, /`a11y` must be false or an object/);
  bad([], /`a11y` must be false or an object/);
  bad({ buttons: [] }, /a11y\.buttons is not an a11y\/accessible-name option \(controls, /);
  bad({ images: 'Icon' }, /a11y\.images must be an array of names/);
  bad({ images: [1] }, /a11y\.images must be an array of names/);
  bad({ ignore: ['x'] }, /a11y\.ignore must be a regular expression, as a string/);
  bad({ imageModules: '(' }, /a11y\.imageModules is not a regular expression: /);
});
