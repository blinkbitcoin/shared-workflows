export declare class ReactNativeFirebaseAppCheckProvider {
    configure(): void;
}
export declare const initializeAppCheck: () => Promise<{}>;
export declare const getToken: () => Promise<{
    token: string;
}>;
