import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Config } from 'jest';
import { type StoryJestOptions, storyJestConfig } from '../../../src/runtime/jest.mts';

const PACKAGE = path.resolve(import.meta.dirname, '../../..');
const APP: Config = {
  preset: '@react-native/jest-preset',
  testRegex: '/app/.*\\.spec\\.tsx$',
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/stories/', '<rootDir>/vendor/'],
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  moduleNameMapper: { '^@app/(.*)$': '<rootDir>/app/$1' },
  transform: { '\\.(ts|tsx)$': '@swc/jest', '\\.js$': 'babel-jest' },
  transformIgnorePatterns: ['node_modules/(?!(react-native|uuid)/)'],
  collectCoverage: true,
  coverageThreshold: { global: { lines: 95 } },
  reporters: ['default'],
  testTimeout: 20000,
};

/** Whether Jest would leave a file as it is, by the configuration's patterns. */
const leaves = (config: Config, file: string): boolean =>
  (config.transformIgnorePatterns ?? []).some((pattern) => new RegExp(pattern).test(file));
/** What compiles a file: the first pattern it matches. */
const compiles = (config: Config, file: string): unknown =>
  Object.entries(config.transform ?? {}).find(([pattern]) => new RegExp(pattern).test(file))?.[1];

describe('storyJestConfig', () => {
  let rootDir = '';
  const under = (name: string): string => `${rootDir}/node_modules/${name}/index.js`;
  const projectsOf = (base: Config, more: Partial<StoryJestOptions> = {}): Config[] =>
    storyJestConfig(base, { rootDir, stories: 'stories/jest', ...more }).projects as Config[];
  const android = (base: Config = APP, more: Partial<StoryJestOptions> = {}): Config =>
    projectsOf(base, more)[0] as Config;
  before(async () => {
    rootDir = await mkdtemp(path.join(tmpdir(), 'story-jest-'));
  });
  after(() => rm(rootDir, { recursive: true }));

  it('runs every story as either phone, and measures no coverage', () => {
    const { projects, ...run } = storyJestConfig(APP, { rootDir, stories: 'stories/jest' });
    assert.deepEqual(run, { rootDir, collectCoverage: false, forceExit: true });
    assert.deepEqual(
      (projects as Config[]).map(({ displayName, haste }) => [displayName, haste]),
      ['android', 'ios'].map((name) => [
        name,
        { defaultPlatform: name, platforms: ['android', 'ios', 'native'] },
      ]),
    );
  });

  it('keeps what the app says of a project, and leaves out what is about a whole run', () => {
    const config = android();
    assert.equal(config.preset, '@react-native/jest-preset');
    for (const name of ['collectCoverage', 'coverageThreshold', 'reporters', 'testTimeout'])
      assert.ok(!(name in config), name);
  });

  it('finds the stories, also where the app’s own tests are told not to look', () => {
    const config = android();
    const tests = new RegExp(String(config.testRegex));
    assert.ok(tests.test(`${rootDir}/stories/jest/send/a.story.spec.tsx`));
    assert.ok(tests.test(`${rootDir}/stories/jest/send/a.serial.story.spec.tsx`));
    assert.ok(!tests.test(`${rootDir}/app/a.spec.tsx`));
    assert.ok(!tests.test(`/elsewhere${rootDir}/stories/jest/a.story.spec.tsx`));
    assert.deepEqual(config.testPathIgnorePatterns, ['/node_modules/', '<rootDir>/vendor/']);
  });

  it('sets the phone up after the app’s own tests, and the app’s part after the phone', () => {
    assert.deepEqual(android(APP, { setupFiles: ['/app/stories/setup.ts'] }).setupFilesAfterEnv, [
      '<rootDir>/jest.setup.ts',
      path.join(PACKAGE, 'src/jest/phone/setup.ts'),
      '/app/stories/setup.ts',
    ]);
  });

  it('compiles the app with its own Babel configuration, in place of its tests’ compiler', () => {
    const [compiler, options] = compiles(android(), '/x/app/a.tsx') as [string, { plugins: [] }];
    assert.equal(compiler, 'babel-jest');
    assert.deepEqual(options, {
      plugins: [path.join(PACKAGE, 'runtime/jest-import-on-demand.cjs')],
    });
    assert.equal(compiles(android(), '/x/app/a.js'), 'babel-jest');
    assert.equal(compiles(android(), '/x/a.svg'), path.join(PACKAGE, 'runtime/jest-svg.cjs'));
    const named = compiles(android(APP, { babelConfig: '/x/babel.cjs' }), '/x/a.mts') as [
      string,
      { configFile: string; presets: unknown[] },
    ];
    assert.equal(named[1].configFile, '/x/babel.cjs');
    assert.deepEqual(named[1].presets, [['@babel/preset-typescript', { allExtensions: true }]]);
  });

  it('compiles this package’s own build and the packages it is told, beside the app’s', () => {
    const config = android(APP, { alsoTransform: ['also-modern'] });
    const built = path.join(PACKAGE, 'dist/jest/phone/setup.js');
    assert.equal((compiles(config, built) as string[])[0], 'babel-jest');
    for (const file of [built, under('react-native'), under('uuid'), under('also-modern')])
      assert.equal(leaves(config, file), false, file);
    assert.equal(leaves(config, under('lodash')), true);
    assert.equal(leaves(android(), under('also-modern')), true);
  });

  it('leaves as React Native’s preset does for an app that says nothing', () => {
    const config = android({});
    assert.equal(leaves(config, under('@react-native/js-polyfills')), false);
    assert.equal(leaves(config, under('lodash')), true);
    assert.deepEqual(config.testPathIgnorePatterns, []);
    assert.deepEqual(config.modulePaths, ['<rootDir>/node_modules']);
    assert.deepEqual(config.setupFilesAfterEnv?.length, 1);
  });

  // Wherever it is installed: beside the app's own packages, or under the one library that uses it.
  it('gives a library that uses cross-fetch the fetch of a phone', () => {
    const { '^cross-fetch$': theirs, ...rest } = android().moduleNameMapper as {
      '^cross-fetch$': string;
    };
    assert.deepEqual(rest, APP.moduleNameMapper);
    assert.equal(path.basename(theirs), 'jest-cross-fetch.cjs');
    const library: Record<string, unknown> = createRequire(import.meta.url)(theirs);
    assert.equal(library, globalThis.fetch);
    for (const name of ['fetch', 'Headers', 'Request', 'Response'] as const)
      assert.equal(library[name], globalThis[name]);
    assert.equal(library.default, globalThis.fetch);
  });
});
