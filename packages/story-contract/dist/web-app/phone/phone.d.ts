type Listener = (value: unknown) => void;
export type Position = {
    latitude: number;
    longitude: number;
};
type Phone = {
    /** Links, share sheets and settings pages the app opened, for a test to read. */
    opened: string[];
    clipboard: string;
    location: Position;
    state: 'active' | 'background';
};
/** Part of localStorage, as a map. */
export declare const store: (area: string) => {
    get: (key: string) => string | null;
    set: (key: string, value: string) => void;
    delete: (key: string) => void;
    keys: () => string[];
};
export declare const phone: Phone;
export declare const storyPhone: Record<string, Listener>;
/** What React and the bundler look for on any object, whether it is there or not. */
export declare const PROBED: ReadonlySet<string>;
/** A library's stand-in that fails by name on anything nobody wrote. */
export declare const strict: <Members extends object>(library: string, members: Members) => Members;
/** Listeners of one event. */
export declare const listeners: <Value>() => {
    add: (listener: (value: Value) => void) => {
        remove: () => undefined;
    };
    tell: (value: Value) => void;
};
export {};
