export declare const ACCESSIBLE: {
    WHEN_UNLOCKED: string;
    AFTER_FIRST_UNLOCK: string;
    ALWAYS: string;
    WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: string;
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: string;
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: string;
};
type Options = {
    service?: string;
} | string | undefined;
export declare const setGenericPassword: (username: string, password: string, o?: Options) => Promise<{
    service: string;
    storage: string;
}>;
export declare const getGenericPassword: (o?: Options) => Promise<any>;
export declare const hasGenericPassword: (o?: Options) => Promise<boolean>;
export declare const resetGenericPassword: (o?: Options) => Promise<boolean>;
export declare const setInternetCredentials: (server: string, username: string, password: string) => Promise<{
    service: string;
    storage: string;
}>;
export declare const getInternetCredentials: (server: string) => Promise<any>;
export declare const hasInternetCredentials: (server: string) => Promise<boolean>;
export declare const resetInternetCredentials: (server: string | {
    server: string;
}) => Promise<void>;
export declare const getAllGenericPasswordServices: () => Promise<string[]>;
export {};
