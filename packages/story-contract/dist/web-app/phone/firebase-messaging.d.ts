export declare const AuthorizationStatus: {
    NOT_DETERMINED: number;
    DENIED: number;
    AUTHORIZED: number;
    PROVISIONAL: number;
    EPHEMERAL: number;
};
declare const quiet: () => () => void;
export declare const getMessaging: () => {};
export declare const requestPermission: () => Promise<number>;
export declare const hasPermission: () => Promise<number>;
export declare const getToken: () => Promise<string>;
export declare const getInitialNotification: () => Promise<null>;
export declare const onMessage: typeof quiet, onNotificationOpenedApp: typeof quiet, onTokenRefresh: typeof quiet;
export declare const setBackgroundMessageHandler: () => void;
declare const _default: typeof getMessaging & {
    AuthorizationStatus: {
        NOT_DETERMINED: number;
        DENIED: number;
        AUTHORIZED: number;
        PROVISIONAL: number;
        EPHEMERAL: number;
    };
};
export default _default;
