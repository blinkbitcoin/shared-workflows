import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

/** One entry of Biome's `overrides`, as far as these tests read it. */
interface BiomeOverride {
  includes: string[];
  formatter?: { enabled: boolean };
  linter?: { domains?: Record<string, string>; rules?: Record<string, Record<string, string>> };
}

/** A biome.json, as far as these tests read it. */
interface BiomeConfig {
  $schema?: string;
  extends?: string[];
  files: { includes: string[] };
  overrides: BiomeOverride[];
  formatter: { enabled: boolean };
  linter: {
    domains: Record<string, string>;
    rules: {
      suspicious: Record<string, unknown>;
      correctness: Record<string, unknown>;
      [group: string]: Record<string, unknown> | undefined;
    };
  };
  markdown: object;
  yaml: object;
}

const json = (file: string): BiomeConfig => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const base = json('../../presets/biome.json');
const today = json('../fixtures/template/biome/today.json');
const future = json('../fixtures/template/biome/future.json');

// How Biome 2 applies `extends`, measured with Biome 2.5.11 against a package
// exporting a base file (the three cases are in docs/consumer-guide.md,
// "Expo presets"): objects merge key by key, the extending file
// winning; arrays - `files.includes` and `overrides` - are CONCATENATED, the
// base's entries first. And the base's globs resolve against the project root
// (the directory of the app's biome.json), not against node_modules.
function merge(first: unknown, second: unknown): unknown {
  if (Array.isArray(first) && Array.isArray(second)) return [...first, ...second];
  if (isObject(first) && isObject(second)) {
    const merged = { ...first };
    for (const [key, value] of Object.entries(second)) merged[key] = key in first ? merge(first[key], value) : value;
    return merged;
  }
  return second;
}
const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const effective = (() => {
  const { extends: _extends, $schema: _schema, ...own } = future;
  return merge(base, own) as BiomeConfig;
})();

const TOOLING = ['scripts/**', 'plugins/**', 'mocks/**', '*.config.*', 'codegen.ts'];

// An icon file (app/assets/icons/*.svg) is drawn by the component that imports
// it, which is where its accessible label belongs; a <title> in the file itself
// is not what a screen reader is given. The base adds this beyond the
// template's file, so the comparison expects it after the tooling override.
const SVG: BiomeOverride = { includes: ['**/*.svg'], linter: { rules: { a11y: { noSvgWithoutTitle: 'off' } } } };

// Biome turns its Playwright domain on by itself when package.json depends on
// @playwright/test (https://biomejs.dev/linter/domains/), and then holds every
// file to it: a node:test file with an async `describe` broke
// usePlaywrightValidDescribeCallback. The base turns the domain off in
// `linter.domains` and back on in an override for the directory the family's
// Playwright preset tests (expo/playwright.mts); an override's `linter.domains`
// applies over the top level's to the files it includes
// (https://biomejs.dev/reference/configuration/#overrides). Measured with Biome
// 2.6.9 on the template: an async describe in e2e/web/ is still reported, the
// same file under src/ is not.
const PLAYWRIGHT_TESTS = 'e2e/web';
const PLAYWRIGHT: BiomeOverride = {
  includes: [`${PLAYWRIGHT_TESTS}/**`],
  linter: { domains: { playwright: 'recommended' } },
};

// Biome 2.6 formats Markdown and YAML, on by default (2.6.2, biomejs/biome#11394
// and #11451). The base says so itself, so a later default cannot switch it off
// unnoticed: Markdown keeps the line breaks it is written with, and YAML takes
// single quotes, the style the template's YAML and every app's JavaScript use.
// There is no option for table alignment: Biome pads every column to its widest cell.
// `parser.frontmatter` (opt-in, added with the Markdown parser in 2.6.2: "The parser
// comes with an opt-in option to enable frontmatter parsing" in Biome's CHANGELOG)
// reads a leading `---` block as YAML front matter. Without it Biome reads the
// block as Markdown, a thematic break and a paragraph, and rewrites a skill's
// `allowed-tools: Bash(make setup:*), Bash(make doctor:*)` to `Bash(make setup:_)`,
// so Claude Code's permission patterns stop matching.
const MARKDOWN = { parser: { frontmatter: true }, formatter: { enabled: true, proseWrap: 'preserve' } };

// release-please writes CHANGELOG.md with `*` bullets and no blank line before
// each `###` heading, and rewrites it on every release, so formatting it would
// fail every release pull request's Format job. Biome still lints it.
const CHANGELOG: BiomeOverride = { includes: ['**/CHANGELOG.md'], formatter: { enabled: false } };
const YAML = { formatter: { enabled: true, quoteStyle: 'single' } };

// The template's switch deletes three files an override named (the console
// guard, its test, and the Expo stand-ins, all now in this package), and the
// base's tooling override now comes first rather than last.
function expectedFromToday() {
  const { $schema: _schema, ...expected } = structuredClone(today);
  const moved = ['src/test/console.ts', 'src/test/console.test.ts', 'src/test/mocks/**'];
  expected.overrides = expected.overrides.map((override) => ({
    ...override,
    includes: override.includes.filter((glob) => !moved.includes(glob)),
  }));
  const tooling = expected.overrides.findIndex((override) => override.includes.join() === TOOLING.join());
  assert.notEqual(tooling, -1, "today's file has the tooling override");
  expected.overrides.unshift(...expected.overrides.splice(tooling, 1));
  expected.overrides.splice(1, 0, SVG, PLAYWRIGHT, CHANGELOG);
  expected.linter.domains.playwright = 'none';
  expected.markdown = MARKDOWN;
  expected.yaml = YAML;
  // Biome 2.6's React rules, which today's file (written for 2.5) predates.
  Object.assign(expected.linter.rules.suspicious, BIOME_26_REACT_SETTINGS.suspicious);
  Object.assign(expected.linter.rules.correctness, BIOME_26_REACT_SETTINGS.correctness);
  return expected;
}

// Biome 2.6.0 promoted 59 nursery rules to stable groups (biomejs/biome#12108;
// the "Promoted 59 nursery rules" entry under 2.6.2 in packages/@biomejs/biome/CHANGELOG.md,
// the first 2.6 release published). These are the ones in the react and
// reactNative domains, each decided by the family's split (docs/decisions/0026):
// oxlint owns the React semantic rules, Biome the generic lint, nothing in both.
// 2.6.5 to 2.6.9 change none of them. A rule set to `undefined` is left at what
// the base's `recommended` preset and domains give it.
const BIOME_26_REACT_RULES = {
  'correctness/noComponentHookFactories': {
    setting: 'off',
    reason:
      "a React Compiler rule (react-hooks' component-hook-factories), which is oxlint's side; it also flags a deliberate hook factory such as the template's createStyles",
  },
  'suspicious/noReactStringRefs': {
    setting: 'off',
    reason: "the same check as oxlint's react/no-string-refs, which the oxlint preset enables",
  },
  'correctness/noReactNativeRawText': {
    setting: { level: 'error', options: { skip: ['Trans'] } },
    reason:
      "React Native only, and oxlint has no such rule, so it stays on; Trans (react-i18next's and Lingui's) renders its text inside the parent's <Text>",
  },
  'correctness/noJsxNamespace': {
    setting: undefined,
    reason: 'no oxlint rule in the preset checks JSX namespace names, so Biome keeps it',
  },
  'correctness/useReactAsyncServerFunction': {
    setting: undefined,
    reason: 'server functions have no oxlint rule in the preset; a React Native app has none, so it never fires',
  },
  'correctness/useReactNativePlatformComponents': {
    setting: undefined,
    reason: 'React Native only, no oxlint counterpart',
  },
  'suspicious/noReactNativeDeepImports': {
    setting: undefined,
    reason: 'React Native only, no oxlint counterpart',
  },
  'suspicious/noJsxLeakedDollar': {
    setting: undefined,
    reason: 'not recommended, so off already; a generic template-literal typo, Biome territory if an app wants it',
  },
  'style/noReactNativeLiteralColors': {
    setting: undefined,
    reason: 'not recommended, so off already; a style choice for the app',
  },
};

const BIOME_26_REACT_SETTINGS: Record<string, Record<string, unknown>> = {};
for (const [name, { setting }] of Object.entries(BIOME_26_REACT_RULES)) {
  const [group, rule] = name.split('/') as [string, string];
  if (setting === undefined) continue;
  BIOME_26_REACT_SETTINGS[group] ??= {};
  BIOME_26_REACT_SETTINGS[group][rule] = setting;
}

test("Biome 2.6's React rules: off where oxlint owns them, otherwise as the base's preset gives them", () => {
  for (const [name, { setting, reason }] of Object.entries(BIOME_26_REACT_RULES)) {
    const [group, rule] = name.split('/') as [string, string];
    assert.ok(reason.length > 0, `${name} has a reason`);
    assert.deepStrictEqual(base.linter.rules[group]?.[rule], setting, `${name}: ${reason}`);
  }
});

test('a rule the base turns off as a duplicate is one the oxlint preset enables', async () => {
  const { RULES } = await import('../../src/presets/oxlint.mts');
  assert.equal(RULES['react/no-string-refs'], 'error', 'noReactStringRefs is off because oxlint runs this');
  assert.equal(RULES['react/static-components'], 'error', "components defined inside others are oxlint's to report");
});

test("an app's noReactNativeRawText skip list adds to the base's Trans", () => {
  // Measured with Biome 2.6.9 (and 2.6.4): a base with skip ["Trans"], an app
  // biome.json extending it with skip ["AppText"]; `<AppText><Trans>x</Trans></AppText>`,
  // `<AppText>y</AppText>` and `<Trans>z</Trans>` all pass. An option array is
  // concatenated like any other, so the app names only its own text components.
  const app = {
    linter: { rules: { correctness: { noReactNativeRawText: { level: 'error', options: { skip: ['AppText'] } } } } },
  };
  const merged = merge(base, app) as BiomeConfig;
  assert.deepStrictEqual(
    (merged.linter.rules.correctness.noReactNativeRawText as { options: { skip: string[] } }).options.skip,
    ['Trans', 'AppText'],
  );
});

test("the template's future biome.json, merged over this base, is today's", () => {
  assert.deepStrictEqual(effective, expectedFromToday());
});

test("moving the tooling override first changes nothing: no other override's files are tooling files", () => {
  assert.deepStrictEqual(effective.overrides[1], SVG, 'the SVG override follows the tooling one');
  assert.deepStrictEqual(effective.overrides[2], PLAYWRIGHT, 'the Playwright override follows the SVG one');
  assert.deepStrictEqual(effective.overrides[3], CHANGELOG, 'the changelog override follows the Playwright one');
  const others = effective.overrides.slice(4).flatMap((override) => override.includes);
  assert.ok(others.length > 0);
  for (const glob of others) assert.ok(glob.startsWith('src/'), `${glob} could overlap the tooling paths`);
});

test("the base holds Biome's Playwright rules to the Playwright preset's test directory", async () => {
  const { createPlaywrightConfig } = await import('../../src/expo/playwright.mts');
  const { testDir } = createPlaywrightConfig({
    env: { WEB_PREVIEW_PORT: '1', EXPO_PUBLIC_API_URL: 'http://localhost:2' },
  });
  assert.equal(testDir, PLAYWRIGHT_TESTS, "the override names the preset's default test directory");
  assert.equal(base.linter.domains.playwright, 'none', 'off everywhere else, even with @playwright/test installed');
  const playwright = base.overrides.filter((override) => override.linter?.domains?.playwright !== undefined);
  assert.deepStrictEqual(playwright, [PLAYWRIGHT]);
});

test('the base switches noSvgWithoutTitle off for SVG files and nothing else', () => {
  const svg = base.overrides.filter((override) => override.includes.some((glob) => glob.endsWith('.svg')));
  assert.deepStrictEqual(svg, [SVG]);
  assert.equal(base.linter.rules.a11y, undefined, 'the rule stays on for an <svg> in a component');
});

test('the base formats Markdown and YAML, saying so rather than leaning on the default', () => {
  assert.deepStrictEqual(base.markdown, MARKDOWN);
  assert.deepStrictEqual(base.yaml, YAML);
  assert.equal(base.formatter.enabled, true, 'the formatter the languages inherit is on');
  for (const glob of base.files.includes.slice(1)) {
    assert.doesNotMatch(glob, /\.(md|ya?ml)\b/, `${glob} would take a Markdown or YAML file out of Biome`);
  }
});

// This package's own Biome, the version apps run.
const BIOME = fileURLToPath(new URL('../../node_modules/.bin/biome', import.meta.url));

// Runs it over a scratch app whose biome.json extends the base, or the base with `overrides` applied.
function formatScratchApp(files: Record<string, string>, overrides: { markdown?: object } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'biome-preset-'));
  try {
    const preset = overrides.markdown
      ? path.join(root, 'preset.json')
      : fileURLToPath(new URL('../../presets/biome.json', import.meta.url));
    if (overrides.markdown) writeFileSync(preset, JSON.stringify({ ...base, markdown: overrides.markdown }));
    writeFileSync(
      path.join(root, 'biome.json'),
      JSON.stringify({ extends: [preset], vcs: { enabled: false }, files: { includes: ['**', '!preset.json'] } }),
    );
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), text);
    }
    const biome = spawnSync(BIOME, ['format', '--write', '.'], { cwd: root, encoding: 'utf8' });
    assert.equal(
      biome.error,
      undefined,
      `could not run biome (${biome.error?.message}): run pnpm install in packages/app-tooling`,
    );
    assert.equal(biome.status, 0, `biome failed:\n${biome.stdout}${biome.stderr}`);
    return Object.fromEntries(Object.keys(files).map((name) => [name, readFileSync(path.join(root, name), 'utf8')]));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const FRONT_MATTER = '---\nname: native-setup\nallowed-tools: Bash(make setup:*), Bash(make doctor:*), Read\n---\n';
const SKILL = `${FRONT_MATTER}\n# Native setup\n\n* Run *make setup*\n`;
const RELEASE_PLEASE =
  '# Changelog\n\n## [1.1.0](https://example.com) (2026-12-01)\n### Features\n\n* **app:** add a screen ([#2](https://example.com/2))\n';

test('the pinned Biome keeps front matter as written and formats the Markdown under it', () => {
  const formatted = formatScratchApp({
    '.claude/skills/native-setup/SKILL.md': SKILL,
    '.claude/agents/reviewer.md': SKILL,
    '.claude/commands/setup.md': SKILL,
    'plugins/store-release/skills/notes/SKILL.md': SKILL,
  });
  for (const [name, text] of Object.entries(formatted)) {
    assert.ok(text.startsWith(FRONT_MATTER), `${name}: the front matter is unchanged:\n${text}`);
    assert.match(text, /^- Run _make setup_$/m, `${name}: the Markdown below it is still formatted`);
  }
});

test('without parser.frontmatter the pinned Biome rewrites a permission pattern, which is why the base sets it', () => {
  const { 'SKILL.md': text } = formatScratchApp({ 'SKILL.md': SKILL }, { markdown: { formatter: MARKDOWN.formatter } });
  assert.match(
    text as string,
    /Bash\(make setup:_\)/,
    `Biome now keeps front matter without the option; the option and this test can go:\n${text}`,
  );
});

test("the pinned Biome leaves release-please's CHANGELOG.md as written, and formats the same text elsewhere", () => {
  const formatted = formatScratchApp({
    'CHANGELOG.md': RELEASE_PLEASE,
    'packages/app/CHANGELOG.md': RELEASE_PLEASE,
    'docs/notes.md': RELEASE_PLEASE,
  });
  assert.equal(formatted['CHANGELOG.md'], RELEASE_PLEASE);
  assert.equal(formatted['packages/app/CHANGELOG.md'], RELEASE_PLEASE);
  assert.notEqual(formatted['docs/notes.md'], RELEASE_PLEASE, 'any other Markdown file is formatted');
});

test('the base turns the formatter off for changelogs and nothing else, and leaves them to the linter', () => {
  const off = base.overrides.filter((override) => override.formatter !== undefined);
  assert.deepStrictEqual(off, [CHANGELOG]);
  assert.equal(CHANGELOG.linter, undefined);
});

test('files.includes: the base starts with the catch-all, the app only adds exclusions', () => {
  // A second `**` in the app's list would put back everything the base
  // excluded before it (Biome's noBiomeFirstException flags exactly that).
  assert.equal(base.files.includes[0], '**');
  for (const glob of future.files.includes) assert.ok(glob.startsWith('!'), glob);
});

test("the base pins no schema version, so it never disagrees with the app's Biome", () => {
  assert.equal(base.$schema, undefined);
  assert.equal(base.extends, undefined);
});

test('the merge the comparison relies on concatenates arrays and merges objects', () => {
  assert.deepEqual(merge({ a: [1], b: { c: 1, d: 1 }, e: 1 }, { a: [2], b: { d: 2 }, f: 2 }), {
    a: [1, 2],
    b: { c: 1, d: 2 },
    e: 1,
    f: 2,
  });
  assert.equal(merge({ a: 1 }, 'scalar'), 'scalar');
});
