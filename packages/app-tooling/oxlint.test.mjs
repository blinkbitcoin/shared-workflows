import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { stubModules } from './fixtures/stubs/register.mjs';

// oxlint is the app's; here its defineConfig is a stand-in that, like the real
// one, returns the configuration it is given.
stubModules({ oxlint: 'oxlint.mjs' });

const { createOxlintConfig, IGNORES, ESLINT_RULES_NOT_CARRIED, RULES, TYPESCRIPT_FILES, TYPESCRIPT_RULES } = await import('./presets/oxlint.mjs');
const { default: future } = await import('./fixtures/template/oxlint/future.mts');

// What the template's ESLint configuration enabled before the switch: the
// rule names `eslint --print-config` printed for an app file, every rule Biome
// owns already switched off. The preset carries each of them or says why not.
const ESLINT_RULES = readFileSync(new URL('./fixtures/template/oxlint/eslint-rules.txt', import.meta.url), 'utf8')
  .split('\n')
  .filter(Boolean);

/** oxlint's name for an ESLint rule. */
const oxlintName = (rule) => rule.replace(/^react-hooks\//, 'react/').replace(/^@typescript-eslint\//, 'typescript/');
const carried = new Set([...Object.keys(RULES), ...Object.keys(TYPESCRIPT_RULES)]);

test("the template's future oxlint.config.mts is the preset with the app's own ignores", () => {
  assert.deepStrictEqual(future, createOxlintConfig({ ignores: ['src/graphql/generated/**', 'src/i18n/locales/**/messages.ts'] }));
});

test('every rule the ESLint configuration enabled is carried, or named with the reason it is not', () => {
  assert.equal(ESLINT_RULES.length, 46, 'the recorded ESLint rule list');
  for (const rule of ESLINT_RULES) {
    const isCarried = carried.has(oxlintName(rule));
    const reason = ESLINT_RULES_NOT_CARRIED[rule];
    assert.ok(isCarried !== Boolean(reason), `${rule}: ${isCarried ? 'carried and also listed as not carried' : 'neither carried nor explained'}`);
  }
  for (const rule of Object.keys(ESLINT_RULES_NOT_CARRIED)) assert.ok(ESLINT_RULES.includes(rule), `${rule} is not one ESLint enabled`);
});

test('nothing is enabled that the ESLint configuration did not enable, so Biome still owns the rest', () => {
  const enabled = new Set(ESLINT_RULES.map(oxlintName));
  for (const rule of carried) assert.ok(enabled.has(rule), `${rule} was not enabled under ESLint`);
  assert.deepEqual(createOxlintConfig().categories, { correctness: 'off' }, "oxlint's default category is off");
});

test('with no options the configuration is the generic one', () => {
  assert.deepStrictEqual(createOxlintConfig(), {
    plugins: ['import', 'react', 'typescript'],
    jsPlugins: ['eslint-plugin-expo'],
    categories: { correctness: 'off' },
    ignorePatterns: IGNORES,
    rules: RULES,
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
    else if (plugin) assert.ok(config.plugins.includes(plugin), rule);
  }
  for (const rule of Object.keys(RULES)) assert.ok(!rule.startsWith('typescript/'), `${rule} would run on JavaScript files`);
  for (const rule of Object.keys(TYPESCRIPT_RULES)) assert.ok(rule.startsWith('typescript/'), rule);
  for (const glob of TYPESCRIPT_FILES) assert.match(glob, /^\*\*\/\*\.[mc]?tsx?$/);
});

test("a bare app's configuration is the same without eslint-plugin-expo and Expo's rules", () => {
  const bare = createOxlintConfig({ stack: 'bare' });
  const expo = createOxlintConfig();
  assert.deepEqual(bare.jsPlugins, []);
  const dropped = Object.keys(expo.rules).filter((name) => !(name in bare.rules));
  assert.deepEqual(dropped, ['expo/no-dynamic-env-var', 'expo/no-env-var-destructuring', 'expo/use-dom-exports']);
  assert.ok(Object.keys(bare.rules).every((name) => expo.rules[name] === bare.rules[name]));
  assert.deepEqual({ ...bare, jsPlugins: expo.jsPlugins, rules: expo.rules }, expo, 'nothing else differs');
});

test('with neither rules nor overrides the result is the preset as it was', () => {
  const config = createOxlintConfig();
  assert.deepStrictEqual(config.rules, RULES);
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
  const mine = { files: ['**/*.test.tsx'], rules: { 'no-unused-expressions': 'off' } };
  const { overrides } = createOxlintConfig({ overrides: [mine] });
  assert.equal(overrides.length, 2);
  assert.deepStrictEqual(overrides[0], { files: TYPESCRIPT_FILES, rules: TYPESCRIPT_RULES });
  assert.deepStrictEqual(overrides[1], mine);
});

test('the options are not mutated, and the result shares nothing with them', () => {
  const rules = { 'no-var': 'off' };
  const overrides = [{ files: ['a/**'], rules: { 'no-var': 'off' } }];
  const before = structuredClone({ rules, overrides });
  const config = createOxlintConfig({ rules, overrides });
  assert.deepStrictEqual({ rules, overrides }, before);
  config.overrides[1].files.push('b/**');
  config.overrides[1].rules['x'] = 'off';
  assert.deepStrictEqual(overrides, before.overrides);
  assert.equal(RULES['no-var'], 'error');
});

test('options that are not what they should be throw a TypeError that names the problem', () => {
  const bad = (options, message) => assert.throws(() => createOxlintConfig(options), { name: 'TypeError', message });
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
