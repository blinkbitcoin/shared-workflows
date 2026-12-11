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

/**
 * The shared command of a script no workflow calls, which sync-tooling's ESLint
 * rewrite (lib/sync-eslint.mjs) gives an app whose own copy ran ESLint.
 * fix:lint fixes with both linters as check:lint checks with both, with the
 * same paths and flags: Biome's `check --write` applies its safe fixes, the
 * formatting and the import order, and oxlint's `--fix` "fixes as many issues
 * as possible; only unfixed issues are reported" (`oxlint --help`, 1.95.0).
 */
export const SHARED_FIX_SCRIPTS = {
  'fix:lint': 'biome check --write . && oxlint --fix --deny-warnings .',
};

/** The shared command for the script `name`, from either table, or undefined. */
export function sharedCommand(name) {
  if (Object.hasOwn(SHARED_SCRIPTS, name)) return SHARED_SCRIPTS[name];
  if (Object.hasOwn(SHARED_FIX_SCRIPTS, name)) return SHARED_FIX_SCRIPTS[name];
  return undefined;
}
