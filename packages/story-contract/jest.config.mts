import path from 'node:path';
import type { Config } from 'jest';
import { storyJestConfig } from './src/runtime/jest.mts';

/*
 * The tests of what runs inside an app's Jest (src/jest): that the driver and the virtual
 * phone do what the stories take for granted, and above all that they fail when they should.
 * They run on the configuration an app gets, as either phone, so a branch only one of them
 * takes counts as covered once. No backend and no network. What runs in the page of an app's web
 * build (src/web-app) is tested beside them. Everything else has node:test tests (test/unit,
 * test/e2e).
 */
// Many of these tests wait for something that never comes, to see the driver say so. A story
// gives the app 15 seconds and more; here it is known beforehand, so half a second will do.
process.env.STORY_WAIT_CAP_MS ??= '500';
// And one that hangs says so within a minute.
process.env.STORY_TEST_TIMEOUT_MS ??= '60000';
process.env.NODE_ENV = 'test';

const rootDir = import.meta.dirname;
// Not at the root, where Babel would find it for the coverage transformer's tests as well.
const babelConfig = path.join(rootDir, 'test/jest/babel.config.cjs');
/** The configuration an app's own tests would have. */
const app: Config = {
  preset: '@react-native/jest-preset',
  setupFiles: [
    './node_modules/@react-native/jest-preset/jest/setup.js',
    './node_modules/react-native-gesture-handler/jestSetup.js',
    './node_modules/react-native-gesture-handler/jest-setup/disableRootViewCheck.js',
  ],
  transform: { '\\.js$': ['babel-jest', { configFile: babelConfig }] },
  resolver: './node_modules/react-native-reanimated/jest/resolver.js',
  // pnpm keeps each package in a folder of its own under node_modules/.pnpm.
  transformIgnorePatterns: [
    'node_modules/(?!(\\.pnpm|(jest-)?react-native|@react-native(-community)?|rn-qr-generator))',
  ],
  // The libraries the phone stands in for entirely are there in name only.
  modulePaths: ['<rootDir>/test/jest/libraries'],
};
const stories = storyJestConfig(app, {
  rootDir,
  stories: 'test/jest',
  babelConfig,
});

/** What runs in the page of an app's web build (src/web-app), in a page of jsdom's. */
const page: Config = {
  displayName: 'page',
  rootDir,
  testRegex: '/test/web-app/.*\\.test\\.tsx?$',
  testEnvironment: '<rootDir>/test/web-app/environment.cjs',
  testEnvironmentOptions: { url: 'http://localhost:8083' },
  transform: { '\\.(ts|tsx|js)$': ['babel-jest', { configFile: babelConfig }] },
  transformIgnorePatterns: ['node_modules/(?!(\\.pnpm|react-native-web|@noble)/)'],
};

const config: Config = {
  ...stories,
  projects: [
    ...(stories.projects as Config[]).map((project) => ({
      ...project,
      testRegex: '/test/jest/.*\\.test\\.tsx?$',
    })),
    page,
  ],
  collectCoverage: true,
  coverageDirectory: 'node_modules/.cache/coverage-jest',
  coverageReporters: ['text'],
  collectCoverageFrom: [
    'src/jest/**/*.{ts,tsx}',
    'runtime/jest-*.cjs',
    // Jest never measures the file it sets tests up with; setup.test.ts holds what it does.
    '!src/jest/phone/setup.ts',
    'src/web-app/**/*.{ts,tsx}',
    '!src/web-app/modules.d.ts',
  ],
  coverageThreshold: { global: { lines: 100, branches: 100, functions: 100, statements: 100 } },
};

export default config;
