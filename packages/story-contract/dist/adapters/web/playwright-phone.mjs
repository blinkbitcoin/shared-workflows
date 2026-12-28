import { readFile } from 'node:fs/promises';
import { fail } from '../../domain/errors.mjs';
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
/** In the page: whether a field has the focus. */
const inField = () => globalThis.document.activeElement?.matches('input,textarea');
export class PlaywrightPhone {
    size;
    browser;
    config;
    lines = [];
    asked = new Set();
    keptFrom = new Set();
    opened = null;
    online = true;
    constructor(browser, config) {
        this.browser = browser;
        this.config = config;
        this.size = { width: config.screen.width, height: config.screen.height };
    }
    async open({ clear, link }) {
        if (clear || this.opened === null) {
            await this.close();
            this.opened = await this.unpack();
            this.online = true;
        }
        if (!this.online)
            fail('unsupported', 'a browser cannot launch the app offline');
        this.asked.clear();
        const url = new URL(this.config.url);
        if (link !== undefined)
            url.searchParams.set('link', link);
        await this.opened.page.goto(url.href, { waitUntil: 'domcontentloaded' });
    }
    async stop() {
        await this.page().goto('about:blank');
        this.asked.clear();
    }
    screen() {
        return this.page().evaluate(() => globalThis.storyContractScreen());
    }
    /** Done once the page has had the tap's click, which gives a field the focus. */
    async touch(at) {
        const clicked = this.page()
            .evaluate((most) => globalThis.storyContractClicked(most), CLICK_MS)
            .catch(() => null);
        await this.finger('touchStart', [at]);
        await this.pause(TAP_MS);
        await this.finger('touchEnd', []);
        await clicked;
    }
    /** Each move has the time it was meant for: how fast it goes is not up to a busy computer. */
    async drag(from, to) {
        const began = Date.now();
        const at = (step) => began + (DRAG_MS / DRAG_STEPS) * step;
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
    async scroll(by) {
        const { mouse } = this.page();
        await mouse.move(this.size.width / 2, this.size.height / 2);
        await mouse.wheel(0, by);
    }
    /** Types once a field has the focus: the tap that gives it answers before it is there. */
    async type(text) {
        await this.focused();
        await this.page().keyboard.type(text);
    }
    async erase() {
        await this.focused();
        await this.page().keyboard.press('ControlOrMeta+A');
        await this.page().keyboard.press('Backspace');
    }
    async enter() {
        await this.page().keyboard.press('Enter');
        await this.hideKeyboard();
    }
    async keyboardOpen() {
        return (await this.page().evaluate(inField)) === true;
    }
    async hideKeyboard() {
        await this.page().evaluate(() => globalThis.document.activeElement?.blur());
    }
    async setOnline(online) {
        await this.now().context.setOffline(!online);
        this.online = online;
    }
    async tell(event, value = null) {
        const took = await this.page().evaluate(async ([name, given]) => {
            const hook = globalThis.storyPhone?.[name];
            if (hook === undefined)
                return false;
            await hook(given);
            return true;
        }, [event, value]);
        if (!took)
            fail('unsupported', `the page has no storyPhone.${event} (docs/web.md)`);
    }
    picture() {
        return this.page().screenshot();
    }
    log() {
        return this.lines.slice(-LOG_LINES);
    }
    refused() {
        return [...this.keptFrom];
    }
    async busy() {
        if (this.asked.size > 0)
            return true;
        return this.page().evaluate(() => globalThis.storyContractLoading());
    }
    async pause(ms) {
        await this.page().waitForTimeout(ms);
    }
    async close() {
        await this.opened?.context.close();
        this.opened = null;
        this.asked.clear();
    }
    /** A touch of the screen, at the time given in milliseconds, or now. */
    async finger(type, touchPoints, at) {
        const when = at === undefined ? {} : { timestamp: at / 1000 };
        await this.now().cdp.send('Input.dispatchTouchEvent', { type, touchPoints, ...when });
    }
    /** Waits for a field to have the focus; when none takes it, the first on screen is given it. */
    async focused() {
        await this.page()
            .waitForFunction(inField, undefined, { timeout: FOCUS_MS })
            .catch(() => this.page().evaluate(() => globalThis.storyContractFocus()));
    }
    now() {
        return this.opened ?? fail('runner', 'the story does something before it launches the app');
    }
    page() {
        return this.now().page;
    }
    /** A phone out of its box, on which the page's host is the only one there is. */
    async unpack() {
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
    outside({ host, protocol }) {
        return host !== new URL(this.config.url).host && !['data:', 'blob:'].includes(protocol);
    }
    refuse(url) {
        this.lines.push(`refused: ${String(url.split(/[?#]/)[0])}`);
        this.keptFrom.add(new URL(url).origin);
    }
    async seal(context) {
        const outside = (url) => this.outside(url);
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
