import { fail } from '../../domain/errors.mjs';
import { PlaywrightPhone } from './playwright-phone.mjs';
/** The consumer's own Playwright: an optional peer, so only a run in a browser needs it. */
const load = () => import('playwright-core');
/** Starts the browser the config names, with no window. */
export const playwrightShop = async (config, playwright = load) => {
    const { chromium } = await playwright().catch((error) => fail('config', `run --web needs the playwright-core package: ${error.message}`));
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
        .catch((error) => fail('runner', `the browser "${config.browser}" did not start: ${error.message}`));
    return { phone: () => new PlaywrightPhone(browser, config), close: () => browser.close() };
};
