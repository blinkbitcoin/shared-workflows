import type { Browser } from 'playwright-core';
import type { WebConfig } from '../../domain/web-config.mts';
import type { Point, ScreenNode } from '../../domain/web-screen.mts';
import type { PhoneEvent, WebPhone } from '../../ports/web-phone.mts';
export declare class PlaywrightPhone implements WebPhone {
    readonly size: {
        readonly width: number;
        readonly height: number;
    };
    private readonly browser;
    private readonly config;
    private readonly lines;
    private readonly asked;
    private readonly keptFrom;
    private opened;
    private online;
    private readonly limit;
    /** Whether the page has left a call unanswered, after which nothing more is asked of it. */
    private silent;
    constructor(browser: Browser, config: WebConfig, limit?: number);
    open({ clear, link }: {
        readonly clear: boolean;
        readonly link?: string;
    }): Promise<void>;
    stop(): Promise<void>;
    screen(): Promise<readonly ScreenNode[]>;
    /** Done once the page has had the tap's click, which gives a field the focus. */
    touch(at: Point): Promise<void>;
    /** Each move has the time it was meant for: how fast it goes is not up to a busy computer. */
    drag(from: Point, to: Point): Promise<void>;
    scroll(by: number): Promise<void>;
    /** Types once a field has the focus: the tap that gives it answers before it is there. */
    type(text: string): Promise<void>;
    erase(characters?: number): Promise<void>;
    enter(): Promise<void>;
    keyboardOpen(): Promise<boolean>;
    hideKeyboard(): Promise<void>;
    setOnline(online: boolean): Promise<void>;
    tell(event: PhoneEvent, value?: unknown): Promise<void>;
    picture(): Promise<Uint8Array>;
    log(): readonly string[];
    refused(): readonly string[];
    busy(): Promise<boolean>;
    elapsed(): number;
    pause(ms: number): Promise<void>;
    close(): Promise<void>;
    /** What the page answers, in time: once it has not, it is asked nothing more. */
    private answer;
    private press;
    /** A touch of the screen, at the time given in milliseconds, or now. */
    private finger;
    /** Waits for a field to have the focus; when none takes it, the first on screen is given it. */
    private focused;
    private now;
    private page;
    /** A phone out of its box, on which the page's host is the only one there is. */
    private unpack;
    private outside;
    private refuse;
    private seal;
}
