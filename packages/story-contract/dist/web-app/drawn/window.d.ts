type Button = {
    text: string;
    onPress?: () => void;
};
export type Window = {
    title?: string;
    message?: string;
    buttons?: Button[];
    /** Closed with the Back key, or by a touch beside it; null when only a button closes it. */
    onDismiss: (() => void) | null;
};
/** Shows a window; what it returns takes it away without an answer. */
export declare const showWindow: (window: Window) => (() => void);
/** What Back does while a window is up; false when none is. */
export declare const dismissTopWindow: () => boolean;
type AlertButton = {
    text?: string;
    onPress?: () => void;
};
type AlertOptions = {
    cancelable?: boolean;
    onDismiss?: () => void;
};
/** React Native's Alert.alert, as Android draws it: Back closes it only when the app says so. */
export declare const showAlert: (title?: string, message?: string, buttons?: AlertButton[], { cancelable, onDismiss }?: AlertOptions) => void;
/** Android's share sheet: it shows what is shared and stays until Back. */
export declare const showShareSheet: (what: string) => Promise<void>;
export {};
