export declare const bootsplash: {
    hide: () => Promise<void>;
    isVisible: () => boolean;
    __esModule: boolean;
    default: {
        hide: () => Promise<void>;
        isVisible: () => boolean;
    };
};
type BrowserAnswer = {
    type: 'cancel' | 'dismiss';
    message?: string;
};
type BrowserOptions = {
    dismissButtonStyle?: 'done' | 'close' | 'cancel';
};
export declare const inAppBrowser: {
    __esModule: boolean;
    default: {
        isAvailable: () => Promise<boolean>;
        open: (url: string, options?: BrowserOptions) => Promise<BrowserAnswer>;
        close: () => void;
    };
    InAppBrowser: {
        isAvailable: () => Promise<boolean>;
        open: (url: string, options?: BrowserOptions) => Promise<BrowserAnswer>;
        close: () => void;
    };
};
/**
 * The fingerprint or face reader, as react-native-fingerprint-scanner tells the app of it, its
 * errors made by the library's own code (createError.js). The prompt is the phone's own window
 * over the app: Android's reads what the app says it is for, and so does an iPhone's for a
 * finger; for a face an iPhone says nothing of it.
 */
export declare const fingerprint: {
    __esModule: boolean;
    default: {
        isSensorAvailable: () => Promise<"Biometrics" | "Face ID" | "Touch ID">;
        authenticate: ({ description }: {
            description?: string;
        }) => Promise<boolean>;
        release: () => void;
    };
};
export declare const credentialsManager: {
    __esModule: boolean;
    signUpWithPassword: ({ username, password }: {
        username: string;
        password: string;
    }) => Promise<{
        type: string;
        username: string;
        password: string;
    }>;
    signIn: () => Promise<{
        username: string;
        password: string;
        type: string;
    }>;
};
type Position = {
    coords: Record<string, number>;
    timestamp: number;
};
type Found = (at: Position) => void;
type NotFound = (error: {
    code: number;
    message: string;
}) => void;
export declare const geolocation: {
    __esModule: boolean;
    default: {
        setRNConfiguration: () => void;
        requestAuthorization: (granted?: () => void, refused?: NotFound) => void;
        getCurrentPosition: (found: Found, refused?: NotFound) => void;
        watchPosition: (found: Found, refused?: NotFound) => number;
        clearWatch: (watch: number) => undefined;
        stopObserving: () => void;
    };
};
export declare const imagePicker: {
    __esModule: boolean;
    launchImageLibrary: (_options?: object, told?: (picked: object) => void) => Promise<{
        assets: {
            uri: string;
        }[];
        didCancel?: undefined;
    } | {
        assets?: undefined;
        didCancel: boolean;
    }>;
};
export declare const firebaseApp: {
    __esModule: boolean;
    getApp: () => {
        name: string;
    };
};
export declare const firebaseAppCheck: {
    __esModule: boolean;
    ReactNativeFirebaseAppCheckProvider: {
        new (): {
            configure(): void;
        };
    };
    initializeAppCheck: () => Promise<{}>;
    getToken: () => Promise<{
        token: string;
    }>;
};
/**
 * Analytics and crash reporting only take what the app sends, so a sink that accepts every
 * call is the whole of their behaviour as the app can see it.
 */
export declare const sink: (getter: string) => Record<string, unknown>;
/**
 * react-native-quick-crypto is Node's crypto, rebuilt for a phone. Under Jest the original
 * is right here, so the fake is the real thing: real keys, real signatures, real randomness.
 */
export declare const quickCrypto: () => any;
/** Crash reporting takes what the app sends; the phone keeps the errors, for a failure's message. */
export declare const crashReporting: () => Record<string, unknown>;
type Modules = () => Record<string, unknown>;
/**
 * Native modules of the app's own libraries, beside the phone's: called from the app's setup
 * file. The list outlives a start of the app, and each start makes the modules anew.
 */
export declare const addNativeModules: (make: Modules) => void;
/**
 * Native modules a library reaches by name: the NFC reader and the reader of codes in a photo,
 * so that the libraries which speak to them run as they are, and what the app adds.
 */
export declare const nativeModules: () => Record<string, unknown>;
export {};
