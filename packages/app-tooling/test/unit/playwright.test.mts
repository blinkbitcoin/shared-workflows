import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlaywrightPresetOptions } from '../../src/expo/playwright.mts';
import { stubModules } from '../fixtures/stubs/register.mjs';

/** The preset's configuration with the parts these tests read, which the preset always writes. */
interface Built {
  testDir?: string;
  use: { baseURL: string };
  webServer: [{ url: string; command: string }, { url: string; command: string }];
}
const build = (options?: PlaywrightPresetOptions) => createPlaywrightConfig(options) as unknown as Built;

// @playwright/test is the app's; here its defineConfig returns what it is given.
stubModules({ '@playwright/test': 'playwright-test.mjs' });

const { createPlaywrightConfig } = await import('../../src/expo/playwright.mts');

// The template's file reads the environment when it is evaluated, so each case
// sets the three variables it reads and then loads both files fresh (a
// distinct query string is a distinct module instance).
const NAMES = ['WEB_PREVIEW_PORT', 'EXPO_PUBLIC_API_URL', 'EXPO_PUBLIC_BASE_URL'];
type Environment = Record<string, string | undefined>;
async function withEnv<T>(env: Environment, run: () => T) {
  const saved = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
  for (const name of NAMES) {
    if (env[name] === undefined) delete process.env[name];
    else process.env[name] = env[name];
  }
  try {
    return await run();
  } finally {
    for (const name of NAMES) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
}

let fresh = 0;
const load = (env: Environment) =>
  withEnv(env, async () => {
    fresh += 1;
    const settle = (file: string) =>
      import(`../fixtures/template/playwright/${file}?${fresh}`).then(
        (module) => ({ config: module.default }),
        (error: Error) => ({ error: error.message }),
      );
    return { today: await settle('today.ts'), future: await settle('future.ts') };
  });

const PORTS = { WEB_PREVIEW_PORT: '8083', EXPO_PUBLIC_API_URL: 'http://localhost:8082/graphql' };

const CASES: [string, Environment][] = [
  ['a local run, served at /', PORTS],
  ['a deploy export, served under its base path', { ...PORTS, EXPO_PUBLIC_BASE_URL: ' /mobile-app// ' }],
  ['no preview port', { EXPO_PUBLIC_API_URL: PORTS.EXPO_PUBLIC_API_URL }],
  ['no mock API address', { WEB_PREVIEW_PORT: PORTS.WEB_PREVIEW_PORT }],
];
for (const [label, env] of CASES) {
  test(`the template's future playwright.config.ts behaves as today's for ${label}`, async () => {
    const { today, future } = await load(env);
    assert.deepStrictEqual(future, today);
  });
}

test('the base path is trimmed and keeps the trailing slash specs navigate from', () => {
  const config = build({ env: { ...PORTS, EXPO_PUBLIC_BASE_URL: '/app/' } });
  assert.equal(config.use.baseURL, 'http://localhost:8083/app/');
  assert.equal(config.webServer[1].url, 'http://localhost:8083/app/');
  assert.equal(config.webServer[0].url, PORTS.EXPO_PUBLIC_API_URL);
});

test('a missing port names the variable and how to set it', () => {
  assert.throws(
    () => createPlaywrightConfig({ env: {} }),
    /WEB_PREVIEW_PORT is not set\. Run the web suite through 'make test-e2e-web'/,
  );
  assert.throws(() => createPlaywrightConfig({ env: { WEB_PREVIEW_PORT: '1' } }), /EXPO_PUBLIC_API_URL is not set/);
});

test("the preview server is this package's serve-dist unless an app names its own", () => {
  assert.equal(build({ env: PORTS }).webServer[1].command, 'pnpm exec serve-dist');
});

test('an app can move the suite and name its own servers', () => {
  const config = build({
    env: PORTS,
    testDir: 'web-tests',
    mockApiCommand: 'pnpm api',
    previewCommand: 'pnpm preview',
  });
  assert.equal(config.testDir, 'web-tests');
  assert.deepEqual(
    config.webServer.map((server) => server.command),
    ['pnpm api', 'pnpm preview'],
  );
});

test('with no options it reads process.env', async () => {
  await withEnv(PORTS, () => {
    assert.equal(build().use.baseURL, 'http://localhost:8083/');
  });
});
