export type WebConfig = {
    /** Where the consumer serves the app's web build; the one host the page may reach. */
    readonly url: string;
    readonly screen: {
        readonly width: number;
        readonly height: number;
        /** Device pixels to a point. */
        readonly scale: number;
        /** The room the status bar and the gesture bar take. */
        readonly safeArea: {
            readonly top: number;
            readonly bottom: number;
        };
    };
    /** The browser as Playwright names it: `chrome`, `msedge`, or `chromium` for its own. */
    readonly browser: string;
    /** How many stories play at once. */
    readonly workers: number;
    /**
     * Fixtures that take something there is one of (a username) from whoever has it: flows with
     * one of these are played one at a time, after the rest.
     */
    readonly exclusive: readonly ExclusiveFixture[];
    /** Stories, or variants, a browser cannot show, each with why. */
    readonly notDrawn: Readonly<Record<string, string>>;
};
/** A fixture with the parameter given, and none of the `unless` values. */
export type ExclusiveFixture = {
    readonly fixture: string;
    readonly param: string;
    readonly unless: Readonly<Record<string, string>>;
};
/** The section, or null when the consumer has none and so has no web build to run on. */
export declare const parseWebConfig: (raw: unknown) => WebConfig | null;
