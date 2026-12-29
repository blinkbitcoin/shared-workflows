import { fail } from '../../domain/errors.mts';
import type { SwipeDirection } from '../../domain/ir.mts';
import {
  belowOf,
  isBehindMessage,
  isThere,
  matchesOf,
  type Point,
  type ScreenNode,
  screenTexts,
  switchesOf,
  type WebTarget,
} from '../../domain/web-screen.mts';
import type { WebPhone } from '../../ports/web-phone.mts';

/*
 * What a story does to the app, in a browser, with the meaning the Maestro commands of the
 * same plan have on a phone (`maestro-yaml-emitter`): a tap waits for its target to come into
 * view and for the screen to stop moving, a check that something shows waits for it, a check
 * that something is absent lets the screen settle first.
 */

/** How long a check waits for something to show, as on a phone (`SHOW_MS`). */
export const SHOW_MS = 15_000;
/** How long the first check after the app opens waits: the page loads its bundle. */
export const START_MS = 60_000;
/** How long a check that something is absent gives it to go. */
export const GONE_MS = 7_000;
/** How long a look that may find nothing takes, from the last thing done to the app (Maestro's). */
export const OPTIONAL_MS = 7_000;
/** How long a tap waits for a message over its target to go. */
const MESSAGE_MS = 6_000;
const SETTLE_MS = 5_000;
const POLL_MS = 50;
/** How far apart two looks at the screen are that say it is still. */
const STILL_MS = 100;
/** The part of the screen one scroll moves, and where a scrolled-to element may end up. */
const SCROLL_PART = 0.35;
const MIDDLE = { up: 0.3, down: 0.7 } as const;
/** How often a target that shows is brought further in, before it is taken where it is. */
const CENTRE_TRIES = 5;
/** A screen that has not moved after this many scrolls is at its end. */
const END_AFTER = 4;
const MAX_SCROLLS = 80;
/**
 * Where a swipe starts and where it ends along its way, as parts of the screen: Maestro's own
 * on Android, so a swipe that opens a sheet on a phone opens it here.
 */
const SWIPES: Readonly<Record<SwipeDirection, { readonly from: Point; readonly to: number }>> = {
  up: { from: { x: 0.5, y: 0.5 }, to: 0.1 },
  down: { from: { x: 0.5, y: 0.2 }, to: 0.9 },
  left: { from: { x: 0.9, y: 0.5 }, to: 0.1 },
  right: { from: { x: 0.1, y: 0.5 }, to: 0.9 },
};

const named = (target: WebTarget): string =>
  target.by === 'id' || target.by === 'flowId' ? `#${target.value}` : JSON.stringify(target.value);

const middleOf = ({ box }: ScreenNode): number => box.y + box.height / 2;

export class WebDriver {
  readonly phone: WebPhone;
  private readonly otherCase = new Set<string>();
  private started = false;
  private stopped = false;
  /** Whether the app has drawn anything since it was opened. */
  private drew = false;
  /** When something was last done to the app, by the phone's clock. */
  private last = 0;

  constructor(phone: WebPhone) {
    this.phone = phone;
  }

  /** What was matched only in another case, for the run to warn about. */
  warnings(): string[] {
    return [...this.otherCase].map(
      (text) => `${text} is on screen only in another case: matched ignoring case`,
    );
  }

  /** Opens the app, on a phone that never had it when asked to clear. */
  async open(clear: boolean): Promise<void> {
    this.starts();
    await this.phone.open({ clear });
  }

  /** Launches the app: over again, or, unless it is to stop first, back to the front. */
  async launch({ clear, stop }: { readonly clear: boolean; readonly stop: boolean }) {
    const toFront = !clear && !stop && !this.stopped;
    await (toFront ? this.phone.tell('foreground') : this.open(clear));
  }

  /** Says something was done to the app, which the time of an optional look counts from. */
  acted(): void {
    this.last = this.phone.elapsed();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.phone.stop();
  }

  /** Opens a link from outside the app: a stopped app starts with it, a running one is told. */
  async openLink(link: string): Promise<void> {
    if (!this.stopped) return this.phone.tell('openLink', link);
    this.starts();
    await this.phone.open({ clear: false, link });
  }

  /** Waits until the app is at rest (no answer due, no spinner) and two looks read the same. */
  async settle(): Promise<void> {
    let before = '';
    for (let waited = 0; waited < SETTLE_MS; waited += STILL_MS) {
      const now = await this.drawn();
      if (now === before && !(await this.phone.busy())) return;
      before = now;
      await this.phone.pause(STILL_MS);
    }
  }

  /** The element a tap on the target would touch now, or null. */
  async look(target: WebTarget): Promise<ScreenNode | null> {
    const found = matchesOf(await this.phone.screen(), target);
    if (found.caseDiffers) this.otherCase.add(target.value);
    return found.nodes[0] ?? null;
  }

  /** Waits for the target to show. */
  async show(target: WebTarget, ms = this.started ? SHOW_MS : START_MS): Promise<ScreenNode> {
    const node = await this.poll(ms, () => this.look(target));
    if (node === null) return this.red(`${named(target)} is not on screen`);
    this.started = true;
    return node;
  }

  /**
   * Waits for the target to show and the screen to settle. The app may move on by itself in the
   * meantime, so an element that was there and went is still the one.
   */
  async steady(target: WebTarget): Promise<ScreenNode> {
    const seen = await this.show(target);
    await this.settle();
    return (await this.look(target)) ?? seen;
  }

  /** Waits for the target to go, from a screen with something on it: a page that died has none. */
  async absent(target: WebTarget): Promise<void> {
    await this.drawnBefore(target);
    await this.settle();
    if (!(await this.goes(target, null, GONE_MS)))
      await this.red(`${named(target)} is still on screen`);
  }

  /**
   * How long a look for the target may still take that may find nothing. An app that has drawn
   * nothing yet is waited for first, and its launch ends there; a stopped one draws nothing.
   */
  async optionalMs(target: WebTarget): Promise<number> {
    if (!this.stopped) await this.drawnBefore(target);
    return this.optionalLeft();
  }

  /** Whether the target, under the anchor when there is one, goes in the time of such a look. */
  async leaves(target: WebTarget, anchor: WebTarget | null): Promise<boolean> {
    await this.optionalMs(target);
    await this.settle();
    return this.goes(target, anchor, this.optionalLeft());
  }

  /** Whether the keyboard opens, or closes, in the time of such a look. */
  async keyboard(open: boolean): Promise<boolean> {
    const look = async () => ((await this.phone.keyboardOpen()) === open ? true : null);
    return (await this.poll(this.optionalLeft(), look)) !== null;
  }

  async tap(target: WebTarget): Promise<void> {
    await this.show(target);
    await this.settle();
    await this.poll(MESSAGE_MS, async () =>
      isBehindMessage(await this.phone.screen(), target) ? null : true,
    );
    await this.touch(await this.show(target));
  }

  /** Types into the field in use, or empties it: once the app has answered the tap before it. */
  async type(text: string): Promise<void> {
    if (text === '') return this.erase();
    await this.settle();
    return this.phone.type(text);
  }

  /** Erases so many characters from the end of the field in use, or all of them. */
  async erase(characters?: number): Promise<void> {
    await this.settle();
    await this.phone.erase(characters);
  }

  async touch({ at }: ScreenNode): Promise<void> {
    if (at !== null) await this.phone.touch(at);
  }

  /** Waits for the target to show under the anchor. */
  async below(target: WebTarget, anchor: WebTarget, ms = SHOW_MS): Promise<ScreenNode> {
    const look = async () => belowOf(await this.phone.screen(), target, anchor);
    return (
      (await this.poll(ms, look)) ?? this.red(`${named(target)} is not below ${named(anchor)}`)
    );
  }

  async expectEnabled(target: WebTarget, enabled: boolean): Promise<void> {
    const look = async () => {
      const node = await this.look(target);
      return node?.enabled === enabled ? node : null;
    };
    if ((await this.poll(SHOW_MS, look)) === null)
      await this.red(`${named(target)} is not ${enabled ? 'enabled' : 'disabled'}`);
  }

  /** The switch the target labels, in the state given (either, for null), if it is there now. */
  async switchNow(target: WebTarget, on: boolean | null): Promise<ScreenNode | null> {
    const switches = switchesOf(await this.phone.screen(), target);
    return switches.find(({ checked }) => on === null || checked === on) ?? null;
  }

  async expectSwitch(target: WebTarget, on: boolean | null): Promise<void> {
    if ((await this.poll(SHOW_MS, () => this.switchNow(target, on))) !== null) return;
    const state = on === null ? 'on screen' : on ? 'on' : 'off';
    return this.red(`the switch ${named(target)} is not ${state}`);
  }

  /** Moves what is under the middle of the screen by a part of it. */
  async scroll(way: 1 | -1 = 1): Promise<void> {
    await this.phone.scroll(way * this.phone.size.height * SCROLL_PART);
  }

  /** Scrolls until the target is as far into the screen as Maestro's `centerElement` wants it. */
  async scrollTo(target: WebTarget, direction: 'up' | 'down' = 'down'): Promise<void> {
    await this.settle();
    const back = direction === 'down' ? 'up' : 'down';
    // What loads while the list moves can push the target behind: look the other way once.
    for (const way of [direction, back] as const) if (await this.scrollFor(target, way)) return;
    return this.red(`${named(target)} was not reached by scrolling ${direction}`);
  }

  /** A finger moved across the screen, or from the target to the screen's edge. */
  async swipe(target: WebTarget | null, direction: SwipeDirection): Promise<void> {
    await this.settle();
    const { width, height } = this.phone.size;
    const { from, to } = SWIPES[direction];
    const start = (target === null ? null : (await this.show(target)).at) ?? {
      x: width * from.x,
      y: height * from.y,
    };
    const upright = direction === 'up' || direction === 'down';
    await this.phone.drag(
      start,
      upright ? { x: start.x, y: height * to } : { x: width * to, y: start.y },
    );
  }

  /** Fails the story, saying what was on screen instead. */
  async red(message: string): Promise<never> {
    const texts = screenTexts(await this.phone.screen()).join(' | ');
    return fail('red', `${message}; on screen: ${texts.slice(0, 600)}`);
  }

  private starts(): void {
    this.started = false;
    this.stopped = false;
    this.drew = false;
  }

  private optionalLeft(): number {
    return Math.max(0, OPTIONAL_MS - (this.phone.elapsed() - this.last));
  }

  /** Waits until something is on screen: an empty one says nothing of what is not there. */
  private async drawnBefore(target: WebTarget): Promise<void> {
    const something = async () => ((await this.phone.screen()).length > 0 ? true : null);
    if ((await this.poll(this.started ? GONE_MS : START_MS, something)) === null)
      await this.red(`nothing is on screen, so ${named(target)} cannot be told absent`);
    if (!this.drew) this.acted();
    this.drew = true;
  }

  /** Whether the target goes in time; what only a message covers is still there. */
  private async goes(target: WebTarget, anchor: WebTarget | null, ms: number): Promise<boolean> {
    const gone = async () => (isThere(await this.phone.screen(), target, anchor) ? null : true);
    return (await this.poll(ms, gone)) !== null;
  }

  private async drawn(): Promise<string> {
    return JSON.stringify(await this.phone.screen());
  }

  private farIn(node: ScreenNode, direction: 'up' | 'down'): boolean {
    const middle = middleOf(node) / this.phone.size.height;
    return direction === 'down' ? middle < MIDDLE.down : middle > MIDDLE.up;
  }

  /**
   * Scrolls the way asked while the target does not show, then by what brings it to the
   * middle. Answers whether the screen moved, which it no longer does at its end.
   */
  private async scrollTowards(node: ScreenNode | null, direction: 'up' | 'down'): Promise<boolean> {
    const before = await this.drawn();
    if (node === null) await this.scroll(direction === 'up' ? -1 : 1);
    else await this.phone.scroll(middleOf(node) - this.phone.size.height / 2);
    await this.phone.pause(STILL_MS);
    return (await this.drawn()) !== before;
  }

  /** Scrolls one way until the target is well inside the screen, or the end is reached. */
  private async scrollFor(target: WebTarget, direction: 'up' | 'down'): Promise<boolean> {
    let stuck = 0;
    let shown = 0;
    for (let turn = 0; turn < MAX_SCROLLS && stuck < END_AFTER; turn += 1) {
      const node = await this.look(target);
      if (node !== null && (this.farIn(node, direction) || ++shown > CENTRE_TRIES)) return true;
      stuck = (await this.scrollTowards(node, direction)) ? 0 : stuck + 1;
    }
    return (await this.look(target)) !== null;
  }

  /** Looks until `look` finds something; null when the time is up. */
  private async poll<Found>(ms: number, look: () => Promise<Found | null>): Promise<Found | null> {
    let found = await look();
    for (let waited = 0; found === null && waited < ms; waited += POLL_MS) {
      await this.phone.pause(POLL_MS);
      found = await look();
    }
    return found;
  }
}
