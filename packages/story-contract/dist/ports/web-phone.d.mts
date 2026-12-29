import type { Point, ScreenNode } from '../domain/web-screen.mts';
/** What the page stands in for a phone's own part: its Back key, its links, its position. */
export type PhoneEvent = 'back' | 'background' | 'foreground' | 'openLink' | 'setLocation';
/** A phone drawn by a browser: one fresh one per flow, with the app of the page on it. */
export interface WebPhone {
    /** Everything on screen that has a text, a label or an id. */
    screen(): Promise<readonly ScreenNode[]>;
    /** Opens the app; with `clear`, on a phone that has never had it; with `link`, by that link. */
    open(options: {
        readonly clear: boolean;
        readonly link?: string;
    }): Promise<void>;
    /** Stops the app: nothing of it runs until it is opened again. */
    stop(): Promise<void>;
    /** A finger put down and lifted, as long as a person's tap takes. */
    touch(at: Point): Promise<void>;
    /** A finger put down at one point and lifted at another. */
    drag(from: Point, to: Point): Promise<void>;
    /** Moves what is under the middle of the screen by this many points; down is positive. */
    scroll(by: number): Promise<void>;
    type(text: string): Promise<void>;
    /** Empties the focused field, or takes so many characters from its end. */
    erase(characters?: number): Promise<void>;
    /** The keyboard's own key that ends the typing. */
    enter(): Promise<void>;
    /** Whether the keyboard is open: a field has the focus. */
    keyboardOpen(): Promise<boolean>;
    /** Takes the focus from the field, which closes the keyboard. */
    hideKeyboard(): Promise<void>;
    setOnline(online: boolean): Promise<void>;
    /** Tells the page something the phone does; fails when the page does not take it. */
    tell(event: PhoneEvent, value?: unknown): Promise<void>;
    picture(): Promise<Uint8Array>;
    /** What the page wrote to its console, and the hosts it was kept from. */
    log(): readonly string[];
    /** Each address the page was kept from: its scheme and host. */
    refused(): readonly string[];
    /** Whether something the page asked for is still unanswered. */
    busy(): Promise<boolean>;
    readonly size: {
        readonly width: number;
        readonly height: number;
    };
    /** How many milliseconds have gone by on the phone's clock, from no moment in particular. */
    elapsed(): number;
    pause(ms: number): Promise<void>;
    close(): Promise<void>;
}
