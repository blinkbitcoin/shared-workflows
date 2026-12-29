type Config = {
    defaultConfig: Record<string, unknown>;
    settings: object;
    lastFetchStatus: string;
    fetchTimeMillis: number;
};
export declare const getRemoteConfig: () => Config;
export declare const getValue: (_config: Config, key: string) => {
    asBoolean: () => boolean;
    asNumber: () => number;
    asString: () => string;
    getSource: () => "default" | "remote" | "static";
};
export declare const ensureInitialized: () => Promise<void>;
export declare const fetchAndActivate: () => Promise<boolean>;
export default getRemoteConfig;
