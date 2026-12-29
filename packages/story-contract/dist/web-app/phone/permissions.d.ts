export declare const RESULTS: {
    UNAVAILABLE: string;
    BLOCKED: string;
    DENIED: string;
    GRANTED: string;
    LIMITED: string;
};
export declare const PERMISSIONS: {
    ANDROID: {};
    IOS: {};
};
export declare const check: () => Promise<string>;
export declare const request: () => Promise<string>;
export declare const openSettings: () => Promise<void>;
