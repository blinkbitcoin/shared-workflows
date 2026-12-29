import type { SwipeDirection } from '../../domain/ir.mts';
import { type ScreenNode, type WebTarget } from '../../domain/web-screen.mts';
import type { WebPhone } from '../../ports/web-phone.mts';
/** How long a check waits for something to show, as on a phone (`SHOW_MS`). */
export declare const SHOW_MS = 15000;
/** How long the first check after the app opens waits: the page loads its bundle. */
export declare const START_MS = 60000;
/** How long a check that something is absent gives it to go. */
export declare const GONE_MS = 7000;
/** How long a look that may find nothing takes, from the last thing done to the app (Maestro's). */
export declare const OPTIONAL_MS = 7000;
export declare class WebDriver {
    readonly phone: WebPhone;
    private readonly otherCase;
    private started;
    private stopped;
    /** Whether the app has drawn anything since it was opened. */
    private drew;
    /** When something was last done to the app, by the phone's clock. */
    private last;
    constructor(phone: WebPhone);
    /** What was matched only in another case, for the run to warn about. */
    warnings(): string[];
    /** Opens the app, on a phone that never had it when asked to clear. */
    open(clear: boolean): Promise<void>;
    /** Launches the app: over again, or, unless it is to stop first, back to the front. */
    launch({ clear, stop }: {
        readonly clear: boolean;
        readonly stop: boolean;
    }): Promise<void>;
    /** Says something was done to the app, which the time of an optional look counts from. */
    acted(): void;
    stop(): Promise<void>;
    /** Opens a link from outside the app: a stopped app starts with it, a running one is told. */
    openLink(link: string): Promise<void>;
    /** Waits until the app is at rest (no answer due, no spinner) and two looks read the same. */
    settle(): Promise<void>;
    /** The element a tap on the target would touch now, or null. */
    look(target: WebTarget): Promise<ScreenNode | null>;
    /** Waits for the target to show. */
    show(target: WebTarget, ms?: number): Promise<ScreenNode>;
    /**
     * Waits for the target to show and the screen to settle. The app may move on by itself in the
     * meantime, so an element that was there and went is still the one.
     */
    steady(target: WebTarget): Promise<ScreenNode>;
    /** Waits for the target to go, from a screen with something on it: a page that died has none. */
    absent(target: WebTarget): Promise<void>;
    /**
     * How long a look for the target may still take that may find nothing. An app that has drawn
     * nothing yet is waited for first, and its launch ends there; a stopped one draws nothing.
     */
    optionalMs(target: WebTarget): Promise<number>;
    /** Whether the target, under the anchor when there is one, goes in the time of such a look. */
    leaves(target: WebTarget, anchor: WebTarget | null): Promise<boolean>;
    /** Whether the keyboard opens, or closes, in the time of such a look. */
    keyboard(open: boolean): Promise<boolean>;
    tap(target: WebTarget): Promise<void>;
    /** Types into the field in use, or empties it: once the app has answered the tap before it. */
    type(text: string): Promise<void>;
    /** Erases so many characters from the end of the field in use, or all of them. */
    erase(characters?: number): Promise<void>;
    touch({ at }: ScreenNode): Promise<void>;
    /** Waits for the target to show under the anchor. */
    below(target: WebTarget, anchor: WebTarget, ms?: number): Promise<ScreenNode>;
    expectEnabled(target: WebTarget, enabled: boolean): Promise<void>;
    /** The switch the target labels, in the state given (either, for null), if it is there now. */
    switchNow(target: WebTarget, on: boolean | null): Promise<ScreenNode | null>;
    expectSwitch(target: WebTarget, on: boolean | null): Promise<void>;
    /** Moves what is under the middle of the screen by a part of it. */
    scroll(way?: 1 | -1): Promise<void>;
    /** Scrolls until the target is as far into the screen as Maestro's `centerElement` wants it. */
    scrollTo(target: WebTarget, direction?: 'up' | 'down'): Promise<void>;
    /** A finger moved across the screen, or from the target to the screen's edge. */
    swipe(target: WebTarget | null, direction: SwipeDirection): Promise<void>;
    /** Fails the story, saying what was on screen instead. */
    red(message: string): Promise<never>;
    private starts;
    private optionalLeft;
    /** Waits until something is on screen: an empty one says nothing of what is not there. */
    private drawnBefore;
    /** Whether the target goes in time; what only a message covers is still there. */
    private goes;
    private drawn;
    private farIn;
    /**
     * Scrolls the way asked while the target does not show, then by what brings it to the
     * middle. Answers whether the screen moved, which it no longer does at its end.
     */
    private scrollTowards;
    /** Scrolls one way until the target is well inside the screen, or the end is reached. */
    private scrollFor;
    /** Looks until `look` finds something; null when the time is up. */
    private poll;
}
