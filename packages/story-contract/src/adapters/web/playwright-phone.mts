import { readFile } from 'node:fs/promises';
import type { Browser, BrowserContext, CDPSession, Page, Request } from 'playwright-core';
import { fail } from '../../domain/errors.mts';
import type { WebConfig } from '../../domain/web-config.mts';
import type { Point, ScreenNode } from '../../domain/web-screen.mts';
import type { PhoneEvent, WebPhone } from '../../ports/web-phone.mts';
import { ANSWER_MS, unanswered, within } from './limit.mts';

/*
 * A phone drawn by a browser, through Playwright: a browser context of a phone's size, with
 * nothing in it, that can reach the host of the app's page and no other. What a phone does
 * and a page cannot (Back, a link opened from outside) the page takes on
 * `globalThis.storyPhone`, which the consumer's web build puts there (docs/web.md).
 */

const READER = new URL('../../../runtime/web-screen.cjs', import.meta.url);
/** How many moves a drag is made of, and how long it takes: slow enough not to be a tap. */
const DRAG_STEPS = 12;
const DRAG_MS = 200;
/** How long a tap's finger stays down, as a person's: an app may wait before it takes a press. */
const TAP_MS = 120;
/** How long a tap waits for its click, which comes unless the touch was the page's to answer. */
const CLICK_MS = 600;
const LOG_LINES = 400;
/** How long typing waits for a field to take the focus. */
const FOCUS_MS = 3000;

type PageGlobals = {
  storyContractScreen(): ScreenNode[];
  storyContractFocus(): void;
  storyContractLoading(): boolean;
  storyContractClicked(most: number): Promise<void>;
  readonly document: {
    readonly activeElement: { blur(): void; matches(css: string): boolean } | null;
  };
  storyPhone?: Partial<Record<PhoneEvent, (value: unknown) => unknown>>;
};

type TouchType = 'touchStart' | 'touchMove' | 'touchEnd';
type Opened = { readonly context: BrowserContext; readonly page: Page; readonly cdp: CDPSession };

/** In the page: whether a field has the focus. */
const inField = () =>
  (globalThis as unknown as PageGlobals).document.activeElement?.matches('input,textarea');

export class PlaywrightPhone implements WebPhone {
  readonly size: { readonly width: number; readonly height: number };
  private readonly browser: Browser;
  private readonly config: WebConfig;
  private readonly lines: string[] = [];
  private readonly asked = new Set<Request>();
  private readonly keptFrom = new Set<string>();
  private opened: Opened | null = null;
  private online = true;
  private readonly limit: number;
  /** Whether the page has left a call unanswered, after which nothing more is asked of it. */
  private silent = false;

  constructor(browser: Browser, config: WebConfig, limit = ANSWER_MS) {
    this.browser = browser;
    this.config = config;
    this.limit = limit;
    this.size = { width: config.screen.width, height: config.screen.height };
  }

  async open({ clear, link }: { readonly clear: boolean; readonly link?: string }): Promise<void> {
    // Neither does clearing the app's state put a phone back online.
    if (!this.online) fail('unsupported', 'a browser cannot launch the app offline');
    if (clear || this.opened === null) {
      await this.close();
      this.opened = await this.unpack();
    }
    this.asked.clear();
    const url = new URL(this.config.url);
    if (link !== undefined) url.searchParams.set('link', link);
    const answer = await this.opened.page.goto(url.href, { waitUntil: 'domcontentloaded' });
    const status = answer?.status() ?? 0;
    // The server's own page for an error is not the app, whatever it does not show.
    if (status >= 400)
      throw new Error(`the app’s page answered ${status}: ${url.origin}${url.pathname}`);
  }

  async stop(): Promise<void> {
    await this.page().goto('about:blank');
    this.asked.clear();
  }

  screen(): Promise<readonly ScreenNode[]> {
    return this.answer((page) =>
      page.evaluate(() => (globalThis as unknown as PageGlobals).storyContractScreen()),
    );
  }

  /** Done once the page has had the tap's click, which gives a field the focus. */
  async touch(at: Point): Promise<void> {
    const clicked = this.answer((page) =>
      page.evaluate(
        (most) => (globalThis as unknown as PageGlobals).storyContractClicked(most),
        CLICK_MS,
      ),
    ).catch(() => null);
    await this.finger('touchStart', [at]);
    await this.pause(TAP_MS);
    await this.finger('touchEnd', []);
    await clicked;
  }

  /** Each move has the time it was meant for: how fast it goes is not up to a busy computer. */
  async drag(from: Point, to: Point): Promise<void> {
    const began = Date.now();
    const at = (step: number) => began + (DRAG_MS / DRAG_STEPS) * step;
    await this.finger('touchStart', [from], at(0));
    for (let step = 1; step <= DRAG_STEPS; step += 1) {
      const part = step / DRAG_STEPS;
      await this.pause(DRAG_MS / DRAG_STEPS);
      const x = from.x + (to.x - from.x) * part;
      const y = from.y + (to.y - from.y) * part;
      await this.finger('touchMove', [{ x, y }], at(step));
    }
    await this.finger('touchEnd', [], at(DRAG_STEPS));
  }

  async scroll(by: number): Promise<void> {
    await this.answer(({ mouse }) => mouse.move(this.size.width / 2, this.size.height / 2));
    await this.answer(({ mouse }) => mouse.wheel(0, by));
  }

  /** Types once a field has the focus: the tap that gives it answers before it is there. */
  async type(text: string): Promise<void> {
    await this.focused();
    await this.answer(({ keyboard }) => keyboard.type(text));
  }

  async erase(characters?: number): Promise<void> {
    await this.focused();
    await this.press(characters === undefined ? 'ControlOrMeta+A' : 'End');
    for (let left = characters ?? 1; left > 0; left -= 1) await this.press('Backspace');
  }

  async enter(): Promise<void> {
    await this.press('Enter');
    await this.hideKeyboard();
  }

  async keyboardOpen(): Promise<boolean> {
    return (await this.answer((page) => page.evaluate(inField))) === true;
  }

  async hideKeyboard(): Promise<void> {
    await this.answer((page) =>
      page.evaluate(() => (globalThis as unknown as PageGlobals).document.activeElement?.blur()),
    );
  }

  async setOnline(online: boolean): Promise<void> {
    const { context } = this.now();
    await this.answer(() => context.setOffline(!online));
    this.online = online;
  }

  async tell(event: PhoneEvent, value: unknown = null): Promise<void> {
    const took = await this.answer((page) =>
      page.evaluate(
        async ([name, given]) => {
          const hook = (globalThis as unknown as PageGlobals).storyPhone?.[name as PhoneEvent];
          if (hook === undefined) return false;
          await hook(given);
          return true;
        },
        [event, value] as const,
      ),
    );
    if (!took) fail('unsupported', `the page has no storyPhone.${event} (docs/web.md)`);
  }

  picture(): Promise<Uint8Array> {
    return this.answer((page) => page.screenshot());
  }

  log(): readonly string[] {
    return this.lines.slice(-LOG_LINES);
  }

  refused(): readonly string[] {
    return [...this.keptFrom];
  }

  async busy(): Promise<boolean> {
    if (this.asked.size > 0) return true;
    return this.answer((page) =>
      page.evaluate(() => (globalThis as unknown as PageGlobals).storyContractLoading()),
    );
  }

  elapsed(): number {
    return performance.now();
  }

  async pause(ms: number): Promise<void> {
    await this.page().waitForTimeout(ms);
  }

  async close(): Promise<void> {
    const context = this.opened?.context;
    this.opened = null;
    this.silent = false;
    this.asked.clear();
    // One that does not close goes with the browser, and is no story's failure.
    await within(this.limit, async () => context?.close()).catch(() => null);
  }

  /** What the page answers, in time: once it has not, it is asked nothing more. */
  private async answer<Answer>(call: (page: Page) => Promise<Answer>): Promise<Answer> {
    const page = this.page();
    if (this.silent) throw unanswered(this.limit);
    const late = () => {
      this.silent = true;
    };
    return within(this.limit, () => call(page), late);
  }

  private press(key: string): Promise<void> {
    return this.answer(({ keyboard }) => keyboard.press(key));
  }

  /** A touch of the screen, at the time given in milliseconds, or now. */
  private async finger(type: TouchType, touchPoints: Point[], at?: number): Promise<void> {
    const when = at === undefined ? {} : { timestamp: at / 1000 };
    const { cdp } = this.now();
    await this.answer(() => cdp.send('Input.dispatchTouchEvent', { type, touchPoints, ...when }));
  }

  /** Waits for a field to have the focus; when none takes it, the first on screen is given it. */
  private async focused(): Promise<void> {
    await this.page()
      .waitForFunction(inField, undefined, { timeout: FOCUS_MS })
      .catch(() =>
        this.answer((page) =>
          page.evaluate(() => (globalThis as unknown as PageGlobals).storyContractFocus()),
        ),
      );
  }

  private now(): Opened {
    return this.opened ?? fail('runner', 'the story does something before it launches the app');
  }

  private page(): Page {
    return this.now().page;
  }

  /** A phone out of its box, on which the page's host is the only one there is. */
  private async unpack(): Promise<Opened> {
    const { width, height, scale, safeArea } = this.config.screen;
    const context = await this.browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: scale,
      isMobile: true,
      hasTouch: true,
      locale: 'en-US',
      serviceWorkers: 'block',
    });
    await this.seal(context);
    await context.addInitScript({ content: await readFile(READER, 'utf8') });
    const page = await context.newPage();
    page.on('console', (message) => this.lines.push(`${message.type()}: ${message.text()}`));
    page.on('request', (request) => this.asked.add(request));
    page.on('requestfinished', (request) => this.asked.delete(request));
    page.on('requestfailed', (request) => {
      this.asked.delete(request);
      // The seal sees where a request starts out, not where a redirect takes it.
      if (request.redirectedFrom() !== null && this.outside(new URL(request.url())))
        this.refuse(request.url());
    });
    page.on('pageerror', (error) => this.lines.push(`page error: ${String(error.stack)}`));
    const cdp = await context.newCDPSession(page);
    const insets = { ...safeArea, left: 0, right: 0 };
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
    return { context, page, cdp };
  }

  private outside({ host, protocol }: URL): boolean {
    return host !== new URL(this.config.url).host && !['data:', 'blob:'].includes(protocol);
  }

  private refuse(url: string): void {
    this.lines.push(`refused: ${String(url.split(/[?#]/)[0])}`);
    this.keptFrom.add(new URL(url).origin);
  }

  private async seal(context: BrowserContext): Promise<void> {
    const outside = (url: URL) => this.outside(url);
    await context.route(outside, (route) => {
      this.refuse(route.request().url());
      return route.abort('internetdisconnected');
    });
    await context.routeWebSocket(outside, (socket) => {
      this.refuse(socket.url());
      return socket.close();
    });
  }
}
