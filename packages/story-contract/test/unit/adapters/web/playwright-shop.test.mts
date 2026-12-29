import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { playwrightShop } from '../../../../src/adapters/web/playwright-shop.mts';
import { parseWebConfig, type WebConfig } from '../../../../src/domain/web-config.mts';

const config = parseWebConfig({ url: 'http://localhost:1' }) as WebConfig;

type Load = NonNullable<Parameters<typeof playwrightShop>[1]>;
const launching = (launch: (options: unknown) => Promise<unknown>, version = '1.60.0') =>
  (async () => ({ chromium: { launch }, version })) as unknown as Load;

const no = async () => {
  throw new Error('not there');
};

const browser = async () => ({ close: async () => {} });

describe('playwrightShop', () => {
  it('starts the browser the config names, and hands out phones of its size', async () => {
    const seen: unknown[] = [];
    const shop = await playwrightShop(
      config,
      launching(async (options) => {
        seen.push(options);
        return { close: async () => seen.push('closed') };
      }),
    );
    assert.deepEqual(shop.phone().size, { width: 390, height: 844 });
    await shop.close();
    assert.deepEqual(seen, [
      {
        channel: 'chrome',
        headless: true,
        handleSIGTERM: false,
        handleSIGHUP: false,
        // No other host has an address, wherever the request comes from: a redirect, a worker.
        args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
      },
      'closed',
    ]);
  });

  it('says what is missing: the package, or the browser', async () => {
    await assert.rejects(playwrightShop(config, no), {
      code: 'config',
      message: 'run --web needs the playwright-core package: not there',
    });
    await assert.rejects(playwrightShop(config, launching(no)), {
      code: 'runner',
      message: 'the browser "chrome" did not start: not there',
    });
  });

  it('names a playwright-core older than it can use', async () => {
    for (const version of ['1.59.9', '0.99.0'])
      await assert.rejects(playwrightShop(config, launching(browser, version)), {
        code: 'config',
        message: `run --web needs playwright-core 1.60 or newer, not ${version}`,
      });
    for (const version of ['1.60.0-alpha', '1.100.0', '2.0.0'])
      await playwrightShop(config, launching(browser, version));
  });

  it('takes the consumer’s own playwright-core', async () => {
    const unknown = { ...config, browser: 'no-such-browser' };
    await assert.rejects(playwrightShop(unknown), { code: 'runner' });
  });
});
