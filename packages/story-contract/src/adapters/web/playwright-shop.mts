import { createRequire } from 'node:module';
import type { BrowserType } from 'playwright-core';
import { fail } from '../../domain/errors.mts';
import type { WebConfig } from '../../domain/web-config.mts';
import { PlaywrightPhone } from './playwright-phone.mts';
import type { PhoneShop } from './web-flow-runner.mts';

type Playwright = { readonly chromium: Pick<BrowserType, 'launch'>; readonly version: string };

/** The oldest playwright-core a run in a browser works with. */
const OLDEST = { major: 1, minor: 60 } as const;

/** The consumer's own Playwright: an optional peer, so only a run in a browser needs it. */
const load = async (): Promise<Playwright> => {
  const { chromium } = await import('playwright-core');
  const { version } = createRequire(import.meta.url)('playwright-core/package.json');
  return { chromium, version };
};

const assertVersion = (version: string): void => {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  if (major < OLDEST.major || (major === OLDEST.major && minor < OLDEST.minor))
    fail(
      'config',
      `run --web needs playwright-core ${OLDEST.major}.${OLDEST.minor} or newer, not ${version}`,
    );
};

/** Starts the browser the config names, with no window. */
export const playwrightShop = async (
  config: WebConfig,
  playwright: () => Promise<Playwright> = load,
): Promise<PhoneShop> => {
  const { chromium, version } = await playwright().catch((error: Error) =>
    fail('config', `run --web needs the playwright-core package: ${error.message}`),
  );
  assertVersion(version);
  const browser = await chromium
    .launch({
      channel: config.browser,
      headless: true,
      // Playwright's own answer to a stop closes the browser and leaves this program running.
      handleSIGTERM: false,
      handleSIGHUP: false,
      // A phone refuses what its page asks of another host, but does not see where a redirect
      // leads: so no other host has an address at all.
      args: [`--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${new URL(config.url).hostname}`],
    })
    .catch((error: Error) =>
      fail('runner', `the browser "${config.browser}" did not start: ${error.message}`),
    );
  return { phone: () => new PlaywrightPhone(browser, config), close: () => browser.close() };
};
