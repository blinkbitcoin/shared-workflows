export declare const statusCodes: {
    SIGN_IN_CANCELLED: string;
    IN_PROGRESS: string;
    PLAY_SERVICES_NOT_AVAILABLE: string;
    SIGN_IN_REQUIRED: string;
};
export declare const GoogleSignin: {
    configure: () => void;
    hasPlayServices: () => Promise<boolean>;
    getCurrentUser: () => null;
    hasPreviousSignIn: () => false;
};
