export declare const asyncStorage: {
    __esModule: boolean;
    default: {
        getItem: (key: string) => Promise<string | null>;
        setItem: (key: string, value: string) => Promise<void>;
        removeItem: (key: string) => Promise<undefined>;
        getMany: (keys: string[]) => Promise<{
            [k: string]: string | null;
        }>;
        setMany: (values: Record<string, string>) => Promise<void>;
        removeMany: (keys: string[]) => Promise<void>;
        getAllKeys: () => Promise<string[]>;
        clear: () => Promise<void>;
    };
    createAsyncStorage: (name: string) => {
        getItem: (key: string) => Promise<string | null>;
        setItem: (key: string, value: string) => Promise<void>;
        removeItem: (key: string) => Promise<undefined>;
        getMany: (keys: string[]) => Promise<{
            [k: string]: string | null;
        }>;
        setMany: (values: Record<string, string>) => Promise<void>;
        removeMany: (keys: string[]) => Promise<void>;
        getAllKeys: () => Promise<string[]>;
        clear: () => Promise<void>;
    };
};
type CloudOptions = {
    cloudSync?: boolean;
};
type KeychainOptions = (CloudOptions & {
    service?: string;
    accessible?: string;
}) | string;
type ServerOptions = (CloudOptions & {
    server: string;
}) | string;
export declare const keychain: {
    ACCESSIBLE: {
        WHEN_UNLOCKED: string;
        AFTER_FIRST_UNLOCK: string;
        ALWAYS: string;
        WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: string;
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: string;
        AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: string;
        ALWAYS_THIS_DEVICE_ONLY: string;
    };
    setGenericPassword: (username: string, password: string, options?: KeychainOptions) => Promise<{
        service: string;
        storage: string;
    }>;
    getGenericPassword: (options?: KeychainOptions) => Promise<false | {
        storage: string;
        username: string;
        password: string;
    }>;
    hasGenericPassword: (options?: KeychainOptions) => Promise<boolean>;
    resetGenericPassword: (options?: KeychainOptions) => Promise<boolean>;
    setInternetCredentials: (server: string, username: string, password: string, options?: CloudOptions) => Promise<{
        service: string;
        storage: string;
    }>;
    getInternetCredentials: (server: string, options?: CloudOptions) => Promise<false | {
        storage: string;
        username: string;
        password: string;
    }>;
    hasInternetCredentials: (server: ServerOptions) => Promise<boolean>;
    resetInternetCredentials: (server: ServerOptions) => Promise<boolean>;
    __esModule: boolean;
    default: {
        ACCESSIBLE: {
            WHEN_UNLOCKED: string;
            AFTER_FIRST_UNLOCK: string;
            ALWAYS: string;
            WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: string;
            WHEN_UNLOCKED_THIS_DEVICE_ONLY: string;
            AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: string;
            ALWAYS_THIS_DEVICE_ONLY: string;
        };
        setGenericPassword: (username: string, password: string, options?: KeychainOptions) => Promise<{
            service: string;
            storage: string;
        }>;
        getGenericPassword: (options?: KeychainOptions) => Promise<false | {
            storage: string;
            username: string;
            password: string;
        }>;
        hasGenericPassword: (options?: KeychainOptions) => Promise<boolean>;
        resetGenericPassword: (options?: KeychainOptions) => Promise<boolean>;
        setInternetCredentials: (server: string, username: string, password: string, options?: CloudOptions) => Promise<{
            service: string;
            storage: string;
        }>;
        getInternetCredentials: (server: string, options?: CloudOptions) => Promise<false | {
            storage: string;
            username: string;
            password: string;
        }>;
        hasInternetCredentials: (server: ServerOptions) => Promise<boolean>;
        resetInternetCredentials: (server: ServerOptions) => Promise<boolean>;
    };
};
export declare const secureKeyStore: {
    __esModule: boolean;
    ACCESSIBLE: {
        WHEN_UNLOCKED: string;
        AFTER_FIRST_UNLOCK: string;
        ALWAYS: string;
        WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: string;
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: string;
        AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: string;
        ALWAYS_THIS_DEVICE_ONLY: string;
    };
    default: {
        get: (key: string) => Promise<string>;
        set: (key: string, value: string) => Promise<string>;
        remove: (key: string) => Promise<string>;
        setResetOnAppUninstallTo: () => true;
    };
};
export declare const clipboard: {
    __esModule: boolean;
    default: {
        getString: () => Promise<string>;
        setString: (text: string) => void;
        hasString: () => Promise<boolean>;
    };
};
export {};
