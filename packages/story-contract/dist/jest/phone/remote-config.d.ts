type Source = 'remote' | 'default' | 'static';
/** The library's modular API over the one instance of this start of the app. */
export declare const remoteConfig: () => {
    __esModule: boolean;
    default: () => {
        defaultConfig: Record<string, unknown>;
        get settings(): {
            minimumFetchIntervalMillis: number;
            fetchTimeoutMillis: number;
        } & {
            fetchTimeMillis: number;
        };
        set settings(given: Partial<{
            minimumFetchIntervalMillis: number;
            fetchTimeoutMillis: number;
        }>);
        /** When the last fetch landed; with none, Android answers -1 and an iPhone 0. */
        readonly fetchTimeMillis: number;
        readonly lastFetchStatus: string;
        getValue: (key: string) => {
            asBoolean: () => boolean;
            asNumber: () => number;
            asString: () => string;
            getSource: () => Source;
        };
        ensureInitialized: () => Promise<void>;
        /** Brings the console's values to the phone; true when that changed what is activated. */
        fetchAndActivate: () => Promise<boolean>;
    };
    getRemoteConfig: () => {
        defaultConfig: Record<string, unknown>;
        get settings(): {
            minimumFetchIntervalMillis: number;
            fetchTimeoutMillis: number;
        } & {
            fetchTimeMillis: number;
        };
        set settings(given: Partial<{
            minimumFetchIntervalMillis: number;
            fetchTimeoutMillis: number;
        }>);
        /** When the last fetch landed; with none, Android answers -1 and an iPhone 0. */
        readonly fetchTimeMillis: number;
        readonly lastFetchStatus: string;
        getValue: (key: string) => {
            asBoolean: () => boolean;
            asNumber: () => number;
            asString: () => string;
            getSource: () => Source;
        };
        ensureInitialized: () => Promise<void>;
        /** Brings the console's values to the phone; true when that changed what is activated. */
        fetchAndActivate: () => Promise<boolean>;
    };
    getValue: (given: {
        defaultConfig: Record<string, unknown>;
        get settings(): {
            minimumFetchIntervalMillis: number;
            fetchTimeoutMillis: number;
        } & {
            fetchTimeMillis: number;
        };
        set settings(given: Partial<{
            minimumFetchIntervalMillis: number;
            fetchTimeoutMillis: number;
        }>);
        /** When the last fetch landed; with none, Android answers -1 and an iPhone 0. */
        readonly fetchTimeMillis: number;
        readonly lastFetchStatus: string;
        getValue: (key: string) => {
            asBoolean: () => boolean;
            asNumber: () => number;
            asString: () => string;
            getSource: () => Source;
        };
        ensureInitialized: () => Promise<void>;
        /** Brings the console's values to the phone; true when that changed what is activated. */
        fetchAndActivate: () => Promise<boolean>;
    }, key: string) => {
        asBoolean: () => boolean;
        asNumber: () => number;
        asString: () => string;
        getSource: () => Source;
    };
    ensureInitialized: (given: {
        defaultConfig: Record<string, unknown>;
        get settings(): {
            minimumFetchIntervalMillis: number;
            fetchTimeoutMillis: number;
        } & {
            fetchTimeMillis: number;
        };
        set settings(given: Partial<{
            minimumFetchIntervalMillis: number;
            fetchTimeoutMillis: number;
        }>);
        /** When the last fetch landed; with none, Android answers -1 and an iPhone 0. */
        readonly fetchTimeMillis: number;
        readonly lastFetchStatus: string;
        getValue: (key: string) => {
            asBoolean: () => boolean;
            asNumber: () => number;
            asString: () => string;
            getSource: () => Source;
        };
        ensureInitialized: () => Promise<void>;
        /** Brings the console's values to the phone; true when that changed what is activated. */
        fetchAndActivate: () => Promise<boolean>;
    }) => Promise<void>;
    fetchAndActivate: (given: {
        defaultConfig: Record<string, unknown>;
        get settings(): {
            minimumFetchIntervalMillis: number;
            fetchTimeoutMillis: number;
        } & {
            fetchTimeMillis: number;
        };
        set settings(given: Partial<{
            minimumFetchIntervalMillis: number;
            fetchTimeoutMillis: number;
        }>);
        /** When the last fetch landed; with none, Android answers -1 and an iPhone 0. */
        readonly fetchTimeMillis: number;
        readonly lastFetchStatus: string;
        getValue: (key: string) => {
            asBoolean: () => boolean;
            asNumber: () => number;
            asString: () => string;
            getSource: () => Source;
        };
        ensureInitialized: () => Promise<void>;
        /** Brings the console's values to the phone; true when that changed what is activated. */
        fetchAndActivate: () => Promise<boolean>;
    }) => Promise<boolean>;
};
export {};
