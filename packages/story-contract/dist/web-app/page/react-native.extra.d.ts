import * as React from 'react';
import { showAlert } from '../drawn/window.ts';
import { codegenNativeCommands, codegenNativeComponent, requireNativeComponent } from '../phone/native-component.tsx';
import { NativeModules, TurboModuleRegistry } from '../phone/native-modules.ts';
export { codegenNativeCommands, codegenNativeComponent, NativeModules, requireNativeComponent, TurboModuleRegistry, };
export declare const AccessibilityInfo: any;
export declare const Keyboard: any;
/** Android asks for no text in an alert: React Native does nothing there. */
declare const prompt: (..._asked: unknown[]) => void;
export declare const Alert: {
    alert: typeof showAlert;
    prompt: typeof prompt;
};
export declare const Linking: {
    getInitialURL: () => Promise<string | null>;
    addEventListener: (_event: string, listener: (event: {
        url: string;
    }) => void) => {
        remove: () => undefined;
    };
    openURL: (url: string) => Promise<undefined>;
    canOpenURL: () => Promise<boolean>;
    openSettings: () => Promise<undefined>;
    sendIntent: (action: string) => Promise<undefined>;
};
export declare const AppState: {
    readonly currentState: "active" | "background";
    isAvailable: boolean;
    addEventListener: (event: string, listener: (state: string) => void) => {
        remove: () => void;
    };
};
type BackListener = () => boolean | null | undefined;
/** Android's Back: the last listener added is asked first, and one that answers true ends it. */
export declare const BackHandler: {
    addEventListener: (_event: string, listener: BackListener) => {
        remove: () => void;
    };
    exitApp: () => void;
};
export declare const Share: {
    sharedAction: string;
    dismissedAction: string;
    share: (content: {
        message?: string;
        url?: string;
        title?: string;
    }) => Promise<{
        action: string;
        activityType: null;
    }>;
};
/** React Native 0.88 took it out, and an app that still reads it stops on a phone. */
export declare const InteractionManager: {};
export declare const DevSettings: {
    reload: () => void;
    addMenuItem: () => void;
};
export declare const PermissionsAndroid: {
    PERMISSIONS: {};
    RESULTS: {
        GRANTED: string;
        DENIED: string;
        NEVER_ASK_AGAIN: string;
    };
    check: () => Promise<boolean>;
    request: () => Promise<string>;
    requestMultiple: (names: string[]) => Promise<{
        [k: string]: string;
    }>;
};
export declare const ToastAndroid: {
    SHORT: number;
    LONG: number;
    show: (text: string) => void;
};
export declare const ActionSheetIOS: {};
export declare const Settings: {
    get: () => undefined;
    set: () => void;
    watchKeys: () => 0;
    clearWatch: () => void;
};
export declare const Systrace: {
    beginEvent: () => void;
    endEvent: () => void;
    isEnabled: () => false;
};
export declare const RootTagContext: React.Context<number>;
export declare const unstable_batchedUpdates: (run: (arg: unknown) => void, arg: unknown) => void;
export declare const ReactNativeVersion: {
    version: {
        major: number | undefined;
        minor: number | undefined;
        patch: number | undefined;
    };
};
export declare const StatusBar: any;
export declare const useAnimatedValue: (from: number) => any;
export declare const NativeEventEmitter: any;
type Ripple = {
    background?: unknown;
    useForeground?: boolean;
};
declare const noBackground: () => null;
/** Android's button, which answers a touch with a ripple: here it only answers. */
export declare const TouchableNativeFeedback: (({ background: _background, useForeground: _useForeground, ...props }: Ripple) => React.JSX.Element) & {
    Ripple: typeof noBackground;
    SelectableBackground: typeof noBackground;
    SelectableBackgroundBorderless: typeof noBackground;
    canUseNativeForeground: () => false;
};
type RefreshProps = {
    onRefresh?: () => void;
    enabled?: boolean;
    children?: React.ReactNode;
};
/**
 * A list pulled down at its top asks for a refresh; the browser's version only draws an empty box
 * for it, the first thing in the list. So the list is what is around that box.
 */
export declare const RefreshControl: ({ onRefresh, enabled, ...props }: RefreshProps) => React.JSX.Element;
type FieldProps = {
    style?: unknown;
    keyboardType?: string;
    inputMode?: string;
    showSoftInputOnFocus?: boolean;
};
/** Which field has the focus: the browser's version leaves out one of its two names for it. */
export declare const TextInput: React.ForwardRefExoticComponent<FieldProps & React.RefAttributes<HTMLElement>> & {
    State: any;
};
