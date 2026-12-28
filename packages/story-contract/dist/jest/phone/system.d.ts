import { type Rule } from '../../domain/network-rules.mts';
export declare const linking: {
    getInitialURL: () => Promise<string | null>;
    addEventListener: (_type: 'url', listener: (event: {
        url: string;
    }) => void) => {
        remove: () => undefined;
    };
    openURL: (url: string) => Promise<undefined>;
    canOpenURL: () => Promise<boolean>;
    openSettings: () => Promise<undefined>;
    sendIntent: (action: string) => Promise<undefined>;
};
export declare const appState: {
    readonly currentState: "active" | "background";
    isAvailable: boolean;
    addEventListener: (_type: string, listener: (state: string) => void) => {
        remove: () => undefined;
    };
};
declare const answer: (permission: string) => Promise<string>;
/**
 * Looked up and not asked for, a permission refused for good reads as blocked on an iPhone and
 * as no more than denied on Android, which only says "never ask again" to a request.
 */
declare const lookedUp: (permission: string) => Promise<string>;
export declare const permissions: {
    __esModule: boolean;
    RESULTS: {
        readonly UNAVAILABLE: 'unavailable';
        readonly BLOCKED: 'blocked';
        readonly DENIED: 'denied';
        readonly GRANTED: 'granted';
        readonly LIMITED: 'limited';
    };
    PERMISSIONS: {
        ANDROID: {};
        IOS: {};
    };
    check: typeof lookedUp;
    request: typeof answer;
    openSettings: () => Promise<undefined>;
};
/**
 * What a story breaks between the app and the backend from now on (phone().faults). When
 * nothing connects any more, the connections that were open go too, as they do when a
 * server goes down.
 */
export declare const breakNetwork: (faults: readonly string[], rules: readonly Rule[]) => void;
/**
 * Resolves once the app has no request on its way and has had none for a while, or at the
 * latest after the limit: when a fault may come on (domain/network-rules.mts, QUIET_MS; the
 * story proxy waits the same way for an app on an emulator).
 */
export declare const networkQuiet: () => Promise<void>;
/**
 * The computer's own fetch and timers, for the test itself: never the app's. They are kept
 * when the phone's take their place (installNetwork, installTimers), before any app starts.
 */
export declare const host: () => {
    fetch: typeof fetch;
    setTimeout: typeof setTimeout;
};
/**
 * React Native's Alert: a dialog the phone draws over the app, until one of its buttons is
 * tapped. With no buttons given it has one, "OK". Only Android has a dialog that Back or a
 * tap outside can close, and only when it was asked to be.
 */
export declare const alert: {
    alert: (title?: string, message?: string, buttons?: {
        text?: string;
        onPress?: () => void;
    }[], options?: {
        cancelable?: boolean;
        onDismiss?: () => void;
    }) => void;
};
/**
 * React Native's Share. Android answers "shared" as soon as the sheet is up, whatever the
 * person then does, and shows the message alone; an iPhone answers when the sheet closes.
 */
export declare const share: {
    sharedAction: string;
    dismissedAction: string;
    share: (content: {
        title?: string;
        message?: string;
        url?: string;
    }, _options?: object) => Promise<{
        action: string;
        activityType: null;
    }>;
};
type SharedFile = {
    message?: string;
    url?: string;
    urls?: string[];
    filename?: string;
    failOnCancel?: boolean;
};
export declare const shareLibrary: {
    __esModule: boolean;
    default: {
        open: (options: SharedFile) => Promise<{
            success: boolean;
            dismissedAction: boolean;
            message: string | null;
        }>;
    };
};
export declare const installNetwork: () => void;
/** The app's timers end with its process, as a killed app's do. */
export declare const installTimers: () => void;
/**
 * A promise the app rejected and nobody in it handles. React Native reports one and carries
 * on (Libraries/promiseRejectionTrackingOptions.js: `handleException(error, false)`, not
 * fatal, in a debug build; a store build does not even look), so the app stays as it is and
 * the phone keeps the report. Jest would fail the test that happened to run for it, which is
 * not what a phone does: its listeners step aside while the phone's is in place.
 *
 * The listener is on the computer's own process: the `process` a test file sees is Jest's
 * copy, which is never told of a rejection. Returns what puts Jest's listeners back.
 */
export declare const installRejections: () => (() => void);
declare const androidAnswer: (permission: string) => Promise<"denied" | "granted" | "never_ask_again">;
export declare const permissionsAndroid: {
    RESULTS: {
        readonly GRANTED: 'granted';
        readonly DENIED: 'denied';
        readonly NEVER_ASK_AGAIN: 'never_ask_again';
    };
    PERMISSIONS: {};
    check: (permission: string) => Promise<boolean>;
    request: typeof androidAnswer;
    requestMultiple: (wanted: string[]) => Promise<any>;
};
export {};
