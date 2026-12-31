import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Config } from 'jest';
import { type StoryJestOptions, storyJestConfig } from '../../../src/runtime/jest.mts';
import { fakePackages } from '../../support/packages.mts';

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
    await fakePackages(rootDir);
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

  it('leaves out every option Jest refuses for one project, and warns of', () => {
    const run: Config = {
      bail: 1,
      ci: true,
      maxConcurrency: 2,
      maxWorkers: '50%',
      notify: false,
      onlyFailures: false,
      passWithNoTests: true,
      projects: ['<rootDir>'],
      testNamePattern: 'x',
      testSequencer: './sequencer.js',
      watchPlugins: [],
      watchman: false,
      workerIdleMemoryLimit: '1GB',
      workerThreads: false,
    };
    const config = android({ ...APP, ...run });
    for (const name of Object.keys(run)) assert.ok(!(name in config), name);
  });

  it('finds the stories by its own pattern, for an app that finds its tests by testMatch', () => {
    const { testRegex: _, ...app } = APP;
    const config = android({ ...app, testMatch: ['**/*.spec.tsx'] });
    assert.ok(!('testMatch' in config), 'Jest takes one of the two, and fails on both');
    assert.ok(config.testRegex);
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

  it('has the app note the files that run, and nothing else, while a run asks for it', () => {
    process.env.STORY_FILES_RUN = '/tmp/notes';
    try {
      const pluginsFor = (file: string) =>
        (compiles(android(), file) as [string, { plugins: unknown[] }])[1].plugins;
      assert.deepEqual(pluginsFor('/x/app/a.tsx'), [
        path.join(PACKAGE, 'runtime/jest-import-on-demand.cjs'),
        [path.join(PACKAGE, 'runtime/jest-files-run.cjs'), { root: rootDir }],
      ]);
      assert.equal(pluginsFor('/x/a.mts').length, 1);
      // Before the app's own setup, whose files are run for the story as well.
      const note = path.join(PACKAGE, 'src/jest/phone/note-files.ts');
      assert.deepEqual(android().setupFiles, [note]);
      assert.deepEqual(android({ ...APP, setupFiles: ['/a.ts'] }).setupFiles, [note, '/a.ts']);
    } finally {
      delete process.env.STORY_FILES_RUN;
    }
    assert.ok(!('setupFiles' in android()));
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
    // By its path: the app need not have it, nor find it.
    const preset = fileURLToPath(import.meta.resolve('@babel/preset-typescript'));
    assert.ok(path.isAbsolute(preset));
    assert.deepEqual(named[1].presets, [[preset, { allExtensions: true }]]);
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

  it('fails, naming them, for an app without the packages the stories run on, or with old ones', async () => {
    const app = await mkdtemp(path.join(tmpdir(), 'story-jest-old-'));
    await fakePackages(app, { jest: '29.7.0', 'react-native': null });
    assert.throws(
      () => storyJestConfig(APP, { rootDir: app, stories: 'stories' }),
      /stories in Jest need jest 30 or later \(found 29\.7\.0\), react-native 0\.88 or later \(not installed\)/,
    );
    await rm(app, { recursive: true });
  });

  it('is asked of the app there and by no peer range, which an app without stories would fail', async () => {
    const manifest = JSON.parse(await readFile(path.join(PACKAGE, 'package.json'), 'utf8'));
    const peers = Object.keys(manifest.peerDependencies);
    assert.deepEqual(
      Object.values(manifest.peerDependencies),
      peers.map(() => '*'),
    );
    for (const name of peers)
      assert.equal(manifest.peerDependenciesMeta[name]?.optional, true, name);
    assert.ok(manifest.dependencies['@babel/preset-typescript'], 'what the configuration names');
  });
});
