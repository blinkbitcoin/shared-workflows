import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Config } from 'jest';
import { escapeRegex } from '../domain/text.mts';
import { checkJestVersions } from './jest-versions.mts';

/*
 * The Jest configuration that runs an app's generated story tests on the virtual phone
 * (src/jest), made from the configuration the app's own tests have. Every story runs twice:
 * as the app is on an Android phone and as it is on an iPhone. The platform decides which of
 * the app's .android and .ios files load, what Platform.OS says, and how the phone behaves
 * (the back key, what clearing the app's data keeps).
 */

export type StoryJestOptions = {
  /** The app's root directory, absolute. */
  readonly rootDir: string;
  /** Where the generated story tests are, from the root. */
  readonly stories: string;
  /** The app's own setup files for stories, loaded after the phone's: its own stand-ins. */
  readonly setupFiles?: readonly string[];
  /** Packages under node_modules to compile, beside those the app's own tests compile. */
  readonly alsoTransform?: readonly string[];
  /** The app's Babel configuration, when it is not the one at its root. */
  readonly babelConfig?: string;
};

type Platform = 'android' | 'ios';

/** What a configuration says about a whole run: Jest warns of each of these in one project. */
const WHOLE_RUN = [
  'bail',
  'changedFilesWithAncestor',
  'changedSince',
  'ci',
  'collectCoverage',
  'collectCoverageFrom',
  'collectTests',
  'coverageDirectory',
  'coverageProvider',
  'coverageReporters',
  'coverageThreshold',
  'expand',
  'findRelatedTests',
  'forceExit',
  'json',
  'lastCommit',
  'listTests',
  'logHeapUsage',
  'maxConcurrency',
  'maxWorkers',
  'noStackTrace',
  'notify',
  'notifyMode',
  'onlyChanged',
  'onlyFailures',
  'outputFile',
  'passWithNoTests',
  'projects',
  'randomize',
  'replname',
  'reporters',
  'runTestsByPath',
  'showSeed',
  'testFailureExitCode',
  'testNamePattern',
  'testResultsProcessor',
  'testSequencer',
  'testTimeout',
  'updateSnapshot',
  'useStderr',
  'verbose',
  'watch',
  'watchAll',
  'watchman',
  'watchPlugins',
  'workerGracefulExitTimeout',
  'workerIdleMemoryLimit',
  'workerThreads',
] as const;

/** What the app's own tests are found by, which is not how the stories are. */
const FINDS_TESTS = ['testMatch', 'testRegex'] as const;

const PRESET = fileURLToPath(import.meta.resolve('@babel/preset-typescript'));
const PACKAGE = fileURLToPath(new URL('../../', import.meta.url));
const RUNTIME = path.join(PACKAGE, 'runtime');
/** A setup file of the phone's, beside this one: TypeScript in the sources, built in a release. */
const setupFile = (name: string): string =>
  fileURLToPath(import.meta.url.replace(/runtime\/jest\.m([tj]s)$/, `jest/phone/${name}.$1`));
const SETUP = setupFile('setup');
const BUILT = `${escapeRegex(path.join(PACKAGE, 'dist'))}/.*\\.m?js$`;
/** Under any package of the app's: Jest looks for no `react-native` entry in a package.json. */
const CROSS_FETCH = { '^cross-fetch$': path.join(RUNTIME, 'jest-cross-fetch.cjs') };
/** What React Native's own preset leaves uncompiled, for an app that says nothing itself. */
const UNCOMPILED = 'node_modules/(?!((jest-)?react-native|@react-native(-community)?)/)';

const LEFT_OUT: ReadonlySet<string> = new Set([...WHOLE_RUN, ...FINDS_TESTS]);

const perProject = (base: Config): Config =>
  Object.fromEntries(Object.entries(base).filter(([name]) => !LEFT_OUT.has(name)));

/** A path pattern of a Jest configuration, as Jest reads it for this app. */
const matches = (pattern: string, rootDir: string, file: string): boolean =>
  new RegExp(pattern.replaceAll('<rootDir>', escapeRegex(rootDir))).test(file);

/** The app's own code, which notes each file that runs while `run --jest --record` asks. */
const noting = (rootDir: string) =>
  process.env.STORY_FILES_RUN
    ? [[path.join(RUNTIME, 'jest-files-run.cjs'), { root: rootDir }] as const]
    : [];

const transforms = ({ babelConfig, rootDir }: StoryJestOptions, base: Config) => {
  const babel = {
    ...(babelConfig ? { configFile: babelConfig } : {}),
    plugins: [path.join(RUNTIME, 'jest-import-on-demand.cjs')],
  };
  const app = { ...babel, plugins: [...babel.plugins, ...noting(rootDir)] };
  const ours: NonNullable<Config['transform']> = {
    // The app's own Babel configuration, as Metro builds it for a phone. Metro itself, not
    // Babel, turns an `import()` into a module loaded on demand: that part is the plugin's.
    '\\.(ts|tsx)$': ['babel-jest', app],
    // React Native's Babel preset reads TypeScript by a file's ending, and knows .ts and .tsx.
    '\\.mts$': ['babel-jest', { ...babel, presets: [[PRESET, { allExtensions: true }]] }],
    [BUILT]: ['babel-jest', babel],
    '^.+\\.svg$': path.join(RUNTIME, 'jest-svg.cjs'),
  };
  // The first pattern a file matches decides, so ours come before the app's.
  return { ...ours, ...base.transform, ...ours };
};

/** The app's patterns, each made to let past what a story needs compiled as well. */
const uncompiled = (base: Config, also: readonly string[]): string[] => {
  const compiled = [BUILT, ...also.map((name) => `/node_modules/${escapeRegex(name)}/`)].join('|');
  return (base.transformIgnorePatterns ?? [UNCOMPILED]).map(
    (pattern) => `^(?!.*(?:${compiled})).*(?:${pattern})`,
  );
};

const onPlatform = (base: Config, options: StoryJestOptions, platform: Platform): Config => {
  const { rootDir, stories, setupFiles = [], alsoTransform = [] } = options;
  const story = path.join(rootDir, stories, 'a.story.spec.tsx');
  return {
    ...perProject(base),
    displayName: platform,
    rootDir,
    testRegex: `^${escapeRegex(path.join(rootDir, stories))}/.*\\.story\\.spec\\.tsx$`,
    // The app's own tests leave the stories out; here they are all there is.
    testPathIgnorePatterns: (base.testPathIgnorePatterns ?? []).filter(
      (pattern) => !matches(pattern, rootDir, story),
    ),
    haste: { defaultPlatform: platform, platforms: ['android', 'ios', 'native'] },
    ...(process.env.STORY_FILES_RUN
      ? { setupFiles: [setupFile('note-files'), ...(base.setupFiles ?? [])] }
      : {}),
    setupFilesAfterEnv: [...(base.setupFilesAfterEnv ?? []), SETUP, ...setupFiles],
    // The phone's stand-ins are for the app's libraries, wherever this package is installed.
    modulePaths: [...(base.modulePaths ?? []), '<rootDir>/node_modules'],
    moduleNameMapper: { ...base.moduleNameMapper, ...CROSS_FETCH },
    transform: transforms(options, base),
    transformIgnorePatterns: uncompiled(base, alsoTransform),
  };
};

export const storyJestConfig = (base: Config, options: StoryJestOptions): Config => {
  checkJestVersions(options.rootDir);
  return {
    rootDir: options.rootDir,
    collectCoverage: false,
    forceExit: true,
    projects: (['android', 'ios'] as const).map((platform) => onPlatform(base, options, platform)),
  };
};
