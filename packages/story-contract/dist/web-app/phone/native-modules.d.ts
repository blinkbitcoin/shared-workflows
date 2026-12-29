export declare const nativeModules: Record<string, object>;
/** The app's own native modules, by the name it asks for. */
export declare const addNativeModules: (modules: Readonly<Record<string, object>>) => void;
export declare const TurboModuleRegistry: {
    get: (name: string) => object | null;
    getEnforcing: (name: string) => {};
};
