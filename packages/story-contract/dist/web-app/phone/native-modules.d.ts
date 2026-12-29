export declare const nativeModules: Record<string, object | null>;
/** The app's own native modules, by the name it asks for; null for one an Android phone lacks. */
export declare const addNativeModules: (modules: Readonly<Record<string, object | null>>) => void;
/** `NativeModules`, as the app and its libraries read it. */
export declare const NativeModules: Record<string, object | null>;
export declare const TurboModuleRegistry: {
    get: (name: string) => object | null;
    getEnforcing: (name: string) => {};
};
