import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { Browser } from 'playwright-core';
import { PlaywrightPhone } from '../../../../src/adapters/web/playwright-phone.mts';
import { parseWebConfig, type WebConfig } from '../../../../src/domain/web-config.mts';

const config = parseWebConfig({
  url: 'http://localhost:8083/app',
  screen: { width: 100, height: 200, scale: 3, safeArea: { top: 20, bottom: 10 } },
}) as WebConfig;

type Handler = (event: unknown) => unknown;
type Outside = (url: URL) => boolean;
type PageFunction = (argument: unknown) => unknown;

/** What the page has on its `globalThis`: its functions run in this process. */
const page = globalThis as unknown as Record<string, unknown>;
const PUT = ['document', 'storyPhone', 'storyContractScreen', 'storyContractClicked'];
PUT.push('storyContractFocus', 'storyContractLoading');

/** A browser that keeps what it is asked, in words. */
const fakeBrowser = ({ focusable = true, status = 200, stuck = false } = {}) => {
  const done: string[] = [];
  const handlers = new Map<string, Handler>();
  const sealed: { outside?: Outside; route?: Handler; socket?: Handler } = {};
  const note = async (what: string) => {
    done.push(what);
  };
  const thePage = {
    on: (event: string, handler: Handler) => handlers.set(event, handler),
    goto: async (url: string) => {
      await note(`goto ${url}`);
      return url === 'about:blank' || status === 0 ? null : { status: () => status };
    },
    evaluate: async (run: PageFunction, argument: unknown) => run(argument),
    waitForFunction: async (run: PageFunction) => {
      run(undefined);
      if (!focusable) throw new Error('Timeout 3000ms exceeded');
    },
    waitForTimeout: (ms: number) => note(`wait ${Math.round(ms)}`),
    screenshot: async () => new Uint8Array([7]),
    keyboard: {
      type: (text: string) => note(`type ${text}`),
      press: (key: string) => note(`press ${key}`),
    },
    mouse: {
      move: (x: number, y: number) => note(`move ${x},${y}`),
      wheel: (x: number, y: number) => note(`wheel ${x},${y}`),
    },
  };
  const send = (method: string, sent: unknown) => note(`${method} ${JSON.stringify(sent)}`);
  const context = {
    route: async (outside: Outside, handler: Handler) => {
      Object.assign(sealed, { outside, route: handler });
    },
    routeWebSocket: async (_outside: Outside, handler: Handler) => {
      sealed.socket = handler;
    },
    addInitScript: async ({ content }: { content: string }) => {
      assert.match(content, /storyContractScreen/);
    },
    newPage: async () => thePage,
    newCDPSession: async () => ({ send }),
    setOffline: (offline: boolean) => note(offline ? 'offline' : 'online'),
    close: () => (stuck ? new Promise(() => {}) : note('closed')),
  };
  const opened: unknown[] = [];
  const browser = {
    newContext: async (options: unknown) => {
      opened.push(options);
      return context;
    },
  } as unknown as Browser;
  const tell = (event: string, value: unknown) => (handlers.get(event) as Handler)(value);
  return { browser, done, opened, sealed, tell };
};

const setUp = async (options?: Parameters<typeof fakeBrowser>[0]) => {
  const fake = fakeBrowser(options);
  const phone = new PlaywrightPhone(fake.browser, config, 50);
  await phone.open({ clear: true });
  fake.done.length = 0;
  return { ...fake, phone };
};

afterEach(() => {
  for (const name of PUT) delete page[name];
});

describe('PlaywrightPhone: opening', () => {
  it('is a phone of the size the config gives, new when cleared and kept when not', async () => {
    const { browser, done, opened } = fakeBrowser();
    const phone = new PlaywrightPhone(browser, config);
    assert.deepEqual(phone.size, { width: 100, height: 200 });
    await phone.open({ clear: false });
    await phone.open({ clear: false });
    assert.equal(opened.length, 1);
    await phone.open({ clear: true });
    await phone.close();
    await phone.close();
    assert.equal(opened.length, 2);
    assert.deepEqual(opened[0], {
      viewport: { width: 100, height: 200 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      locale: 'en-US',
      serviceWorkers: 'block',
    });
    const insets =
      'Emulation.setSafeAreaInsetsOverride {"insets":{"top":20,"bottom":10,"left":0,"right":0}}';
    const goto = 'goto http://localhost:8083/app';
    assert.deepEqual(done, [insets, goto, goto, 'closed', insets, goto, 'closed']);
  });

  it('takes a page the server refuses for no app at all', async () => {
    const { browser } = fakeBrowser({ status: 502 });
    const phone = new PlaywrightPhone(browser, config);
    await assert.rejects(phone.open({ clear: true, link: 'app://login?token=t1' }), {
      message: 'the app’s page answered 502: http://localhost:8083/app',
    });
    // Playwright has no answer to tell of for a page it already had.
    await new PlaywrightPhone(fakeBrowser({ status: 0 }).browser, config).open({ clear: true });
  });

  it('stops the app, and starts it with the link that opened it', async () => {
    const { phone, done, opened } = await setUp();
    await phone.stop();
    await phone.open({ clear: false, link: 'app://login?token=a b&as=x' });
    assert.equal(opened.length, 1);
    assert.deepEqual(done, [
      'goto about:blank',
      'goto http://localhost:8083/app?link=app%3A%2F%2Flogin%3Ftoken%3Da+b%26as%3Dx',
    ]);
  });

  it('has its keyboard open while a field has the focus', async () => {
    const { phone } = await setUp();
    page.document = { activeElement: null };
    assert.equal(await phone.keyboardOpen(), false);
    page.document = { activeElement: { matches: (css: string) => css === 'input,textarea' } };
    assert.equal(await phone.keyboardOpen(), true);
  });

  it('does nothing before the app is launched', async () => {
    const phone = new PlaywrightPhone(fakeBrowser().browser, config);
    await assert.rejects(phone.pause(1), {
      code: 'runner',
      message: 'the story does something before it launches the app',
    });
  });

  it('reaches the page’s host alone, and lists what it was kept from', async () => {
    const { phone, sealed } = await setUp();
    const outside = sealed.outside as Outside;
    assert.equal(outside(new URL('http://localhost:8083/graphql')), false);
    assert.equal(outside(new URL('data:text/plain,x')), false);
    assert.equal(outside(new URL('http://localhost:9/')), true);
    assert.equal(outside(new URL('https://example.com/')), true);
    const answers = [
      sealed.route?.({
        request: () => ({ url: () => 'https://example.com/a?token=x#y' }),
        abort: (why: string) => why,
      }),
      sealed.socket?.({ url: () => 'wss://example.com/ws', close: () => 'closed' }),
    ];
    assert.deepEqual(answers, ['internetdisconnected', 'closed']);
    assert.deepEqual(phone.log(), [
      'refused: https://example.com/a',
      'refused: wss://example.com/ws',
    ]);
    assert.deepEqual(phone.refused(), ['https://example.com', 'wss://example.com']);
  });

  it('lists an address a redirect led to, and no other request that failed', async () => {
    const { phone, tell } = await setUp();
    const failed = (url: string, from: object | null) =>
      tell('requestfailed', { url: () => url, redirectedFrom: () => from });
    failed('https://example.com/b?token=x', {});
    failed('http://localhost:8083/moved', {});
    failed('https://example.org/refused-already', null);
    assert.deepEqual(phone.log(), ['refused: https://example.com/b']);
  });

  it('keeps what the page says', async () => {
    const { phone, tell } = await setUp();
    tell('console', { type: () => 'error', text: () => 'oh' });
    tell('pageerror', { stack: 'Error: no' });
    assert.deepEqual(phone.log(), ['error: oh', 'page error: Error: no']);
  });

  it('is busy while an answer is due or the app shows it is at work', async () => {
    const { phone, tell } = await setUp();
    let loading = false;
    page.storyContractLoading = () => loading;
    const [first, second] = [
      {},
      { url: () => 'http://localhost:8083/', redirectedFrom: () => null },
    ];
    tell('request', first);
    tell('request', second);
    assert.equal(await phone.busy(), true);
    tell('requestfinished', first);
    tell('requestfailed', second);
    assert.equal(await phone.busy(), false);
    loading = true;
    assert.equal(await phone.busy(), true);
  });
});

describe('PlaywrightPhone: using it', () => {
  it('reads the screen and takes its picture', async () => {
    const { phone } = await setUp();
    page.storyContractScreen = () => ['a node'];
    assert.deepEqual(await phone.screen(), ['a node']);
    assert.deepEqual(await phone.picture(), new Uint8Array([7]));
  });

  it('taps as long as a person does, and waits for the click', async () => {
    const { phone, done } = await setUp();
    page.storyContractClicked = async (most: number) => done.push(`clicked, or ${most} ms`);
    await phone.touch({ x: 5, y: 6 });
    assert.deepEqual(done, [
      'clicked, or 600 ms',
      'Input.dispatchTouchEvent {"type":"touchStart","touchPoints":[{"x":5,"y":6}]}',
      'wait 120',
      'Input.dispatchTouchEvent {"type":"touchEnd","touchPoints":[]}',
    ]);
    // The tap may take the page away.
    page.storyContractClicked = async () => {
      throw new Error('navigated');
    };
    await phone.touch({ x: 5, y: 6 });
  });

  it('drags in steps, and scrolls what is under the middle', async () => {
    const { phone, done } = await setUp();
    await phone.drag({ x: 0, y: 120 }, { x: 0, y: 0 });
    const moves = done.filter((what) => what.includes('touchMove'));
    assert.equal(moves.length, 12);
    assert.match(String(moves[0]), /"y":110/);
    assert.match(String(moves.at(-1)), /"y":0/);
    // However late they come, their own times tell how fast the finger moved.
    const times = done
      .filter((what) => what.includes('dispatchTouchEvent'))
      .map((what) => Number(/"timestamp":([\d.]+)/.exec(what)?.[1]));
    const steps = times.slice(1).map((time, index) => time - (times[index] as number));
    assert.equal(steps.length, 13);
    for (const step of steps.slice(0, 12)) assert.ok(Math.abs(step - 0.2 / 12) < 0.001, `${step}`);
    done.length = 0;
    await phone.scroll(70);
    assert.deepEqual(done, ['move 50,100', 'wheel 0,70']);
  });

  it('types, empties and ends a field', async () => {
    const { phone, done } = await setUp();
    page.document = { activeElement: { matches: () => true, blur: () => done.push('blur') } };
    await phone.type('hi');
    await phone.erase();
    await phone.enter();
    assert.deepEqual(done, [
      'type hi',
      'press ControlOrMeta+A',
      'press Backspace',
      'press Enter',
      'blur',
    ]);
    page.document = { activeElement: null };
    await phone.hideKeyboard();
    await phone.type('more');
  });

  it('erases as many characters as told, from the end', async () => {
    const { phone, done } = await setUp();
    page.document = { activeElement: { matches: () => true } };
    await phone.erase(2);
    assert.deepEqual(done, ['press End', 'press Backspace', 'press Backspace']);
  });

  it('tells how much time has gone by', async () => {
    const { phone } = await setUp();
    const before = phone.elapsed();
    await new Promise((resume) => setTimeout(resume, 5));
    assert.ok(phone.elapsed() - before >= 4);
  });

  it('gives up on a page that does not answer, and asks it nothing more', async () => {
    const { phone, done } = await setUp();
    const silent = { code: 'runner', message: 'the page has not answered for 0.05 seconds' };
    page.storyContractScreen = () => new Promise(() => {});
    await assert.rejects(phone.screen(), silent);
    page.storyContractScreen = () => done.push('asked');
    await assert.rejects(phone.screen(), silent);
    await assert.rejects(phone.picture(), silent);
    assert.deepEqual(done, []);
    // A new page is asked again.
    await phone.open({ clear: true });
    await phone.screen();
    assert.equal(done.at(-1), 'asked');
  });

  it('leaves a page that does not close to the browser', async () => {
    const { phone } = await setUp({ stuck: true });
    await phone.close();
  });

  it('gives the first field the focus when none has it', async () => {
    const { phone, done } = await setUp({ focusable: false });
    page.document = { activeElement: null };
    page.storyContractFocus = () => done.push('focus');
    await phone.type('hi');
    assert.deepEqual(done, ['focus', 'type hi']);
  });

  it('goes offline and back', async () => {
    const { phone, done } = await setUp();
    await phone.setOnline(false);
    await phone.setOnline(true);
    assert.deepEqual(done, ['offline', 'online']);
    await phone.open({ clear: false });
  });

  it('does not launch the app offline: the page comes over the network', async () => {
    const { phone } = await setUp();
    await phone.setOnline(false);
    // Clearing the app's state does not put a phone back online.
    for (const clear of [false, true])
      await assert.rejects(phone.open({ clear }), {
        code: 'unsupported',
        message: 'a browser cannot launch the app offline',
      });
    await phone.setOnline(true);
    await phone.open({ clear: true });
  });

  it('tells the page what a phone does, and fails when the page does not take it', async () => {
    const { phone } = await setUp();
    await assert.rejects(phone.tell('back'), {
      code: 'unsupported',
      message: 'the page has no storyPhone.back (docs/web.md)',
    });
    const told: unknown[] = [];
    page.storyPhone = { openLink: async (url: unknown) => told.push(url) };
    await phone.tell('openLink', 'app://pay');
    assert.deepEqual(told, ['app://pay']);
  });
});
