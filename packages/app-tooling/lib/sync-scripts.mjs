// The package.json scripts sync-tooling gives an app.

/**
 * The shared command of every script the contract requires. Each runs a
 * program or check this package ships or a pinned tool, so an app that keeps
 * these keeps no command of its own. check:ci alone is a make target: the
 * shared Makefile include runs the CI lint together with the checks around it.
 * check:types runs TypeScript 7 through the @typescript/native alias by path:
 * the app keeps TypeScript 6 as `typescript` for the tools that import its
 * JavaScript API (Expo, Jest), and both packages install a `tsc` command.
 */
export const SHARED_SCRIPTS = {
  'check:types': 'node node_modules/@typescript/native/bin/tsc --noEmit',
  'check:lint': 'biome lint . && oxlint --deny-warnings .',
  'check:format': 'biome format .',
  'check:unused': 'knip',
  'check:spell': 'typos',
  'check:docs': 'check-docs',
  'check:licenses': 'check-licenses',
  'check:expo-health': 'bash node_modules/@blinkbitcoin/app-tooling/checks/expo-health.sh',
  'check:audit': 'pnpm audit --audit-level=high --prod && check-lockfile',
  'check:ci': 'make check-ci',
  'check:secrets': 'bash node_modules/@blinkbitcoin/app-tooling/checks/secrets.sh',
  'check:generated': 'bash node_modules/@blinkbitcoin/app-tooling/checks/generated.sh',
  'check:prebuild': 'check-prebuild',
  'check:release': 'check-release',
  'test:app': 'test-app',
  'test:coverage': 'jest --coverage && check-coverage-empty',
  'test:scripts': 'test-scripts',
  'build:web': 'build-web',
  'test:e2e:web': 'playwright test',
};
