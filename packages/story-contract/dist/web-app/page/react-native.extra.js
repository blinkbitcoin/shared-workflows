import { jsx as _jsx } from "react/jsx-runtime";
// The parts of React Native that react-native-web lacks, or does as a browser and not as a
// phone. What a phone does to an app (Back, a link, the background) comes from
// `storyPhone` (../phone/phone.ts).
import * as React from 'react';
import { Animated, StyleSheet, TouchableWithoutFeedback, View, AccessibilityInfo as WebAccessibilityInfo, NativeEventEmitter as WebEmitter, RefreshControl as WebRefreshControl, StatusBar as WebStatusBar, TextInput as WebTextInput, } from 'react-native-web';
import { keyboard } from '../drawn/keyboard.js';
import { dismissTopWindow, showAlert, showShareSheet } from '../drawn/window.js';
import { withoutScreenReader } from '../phone/accessibility.js';
import { codegenNativeCommands, codegenNativeComponent, requireNativeComponent, } from '../phone/native-component.js';
import { NativeModules, TurboModuleRegistry } from '../phone/native-modules.js';
import { listeners, phone, storyPhone, strict } from '../phone/phone.js';
import { settings } from '../phone/settings.js';
import { versionOf } from './platform-android.js';
import { keyboardOf, takes } from './typed.js';
export { codegenNativeCommands, codegenNativeComponent, NativeModules, requireNativeComponent, TurboModuleRegistry, };
export const AccessibilityInfo = withoutScreenReader(WebAccessibilityInfo);
export const Keyboard = strict('Keyboard', keyboard);
/** Android asks for no text in an alert: React Native does nothing there. */
const prompt = (..._asked) => { };
export const Alert = strict('Alert', { alert: showAlert, prompt });
const links = listeners();
storyPhone.openLink = (url) => links.tell({ url: String(url) });
export const Linking = strict('Linking', {
    // The link a stopped app was started with, which the run puts in the page's address.
    getInitialURL: async () => new URLSearchParams(location.search).get('link'),
    addEventListener: (_event, listener) => links.add(listener),
    openURL: async (url) => void phone.opened.push(url),
    canOpenURL: async () => true,
    openSettings: async () => void phone.opened.push('settings:'),
    sendIntent: async (action) => void phone.opened.push(`intent:${action}`),
});
const states = listeners();
const goTo = (state) => () => {
    if (phone.state === state)
        return;
    phone.state = state;
    states.tell(state);
};
storyPhone.background = goTo('background');
storyPhone.foreground = goTo('active');
export const AppState = strict('AppState', {
    get currentState() {
        return phone.state;
    },
    isAvailable: true,
    addEventListener: (event, listener) => event === 'change' ? states.add(listener) : { remove: () => { } },
});
const backListeners = [];
/** Android's Back: the last listener added is asked first, and one that answers true ends it. */
export const BackHandler = strict('BackHandler', {
    addEventListener: (_event, listener) => {
        backListeners.push(listener);
        return {
            remove: () => {
                const at = backListeners.lastIndexOf(listener);
                if (at >= 0)
                    backListeners.splice(at, 1);
            },
        };
    },
    exitApp: goTo('background'),
});
storyPhone.back = () => {
    // As on a phone: a window of the phone's takes the key, then an open keyboard, then a window
    // of the app's (a Modal closes on Escape), then the app.
    if (dismissTopWindow())
        return;
    if (keyboard.isVisible()) {
        keyboard.dismiss();
        return;
    }
    if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return;
    }
    for (const listener of [...backListeners].reverse())
        if (listener())
            return;
    goTo('background')();
};
export const Share = strict('Share', {
    sharedAction: 'sharedAction',
    dismissedAction: 'dismissedAction',
    // Android answers as soon as the sheet is up, not when something in it is chosen.
    share: async (content) => {
        phone.opened.push(`share:${JSON.stringify(content)}`);
        void showShareSheet(content.message ?? content.url ?? content.title ?? '');
        return { action: 'sharedAction', activityType: null };
    },
});
/** React Native 0.88 took it out, and an app that still reads it stops on a phone. */
export const InteractionManager = strict('InteractionManager (gone since React Native 0.88)', {});
export const DevSettings = strict('DevSettings', {
    reload: () => location.reload(),
    addMenuItem: () => { },
});
export const PermissionsAndroid = strict('PermissionsAndroid', {
    PERMISSIONS: new Proxy({}, { get: (_t, name) => `android.permission.${String(name)}` }),
    RESULTS: { GRANTED: 'granted', DENIED: 'denied', NEVER_ASK_AGAIN: 'never_ask_again' },
    check: async () => true,
    request: async () => 'granted',
    requestMultiple: async (names) => Object.fromEntries(names.map((name) => [name, 'granted'])),
});
export const ToastAndroid = strict('ToastAndroid', {
    SHORT: 0,
    LONG: 1,
    // biome-ignore lint/suspicious/noConsole: the console is where a run in a browser reports
    show: (text) => console.info(`[web] toast: ${text}`), // oxlint-disable-line no-console
});
export const ActionSheetIOS = strict('ActionSheetIOS', {});
export const Settings = strict('Settings', {
    get: () => undefined,
    set: () => { },
    watchKeys: () => 0,
    clearWatch: () => { },
});
export const Systrace = strict('Systrace', {
    beginEvent: () => { },
    endEvent: () => { },
    isEnabled: () => false,
});
export const RootTagContext = React.createContext(0);
export const unstable_batchedUpdates = (run, arg) => run(arg);
export const ReactNativeVersion = { version: versionOf(settings.reactNative) };
export const StatusBar = Object.assign(WebStatusBar, { currentHeight: 28 });
export const useAnimatedValue = (from) => React.useState(() => new Animated.Value(from))[0];
export const NativeEventEmitter = WebEmitter;
const noBackground = () => null;
/** Android's button, which answers a touch with a ripple: here it only answers. */
export const TouchableNativeFeedback = Object.assign(({ background: _background, useForeground: _useForeground, ...props }) => (_jsx(TouchableWithoutFeedback, { ...props })), {
    Ripple: noBackground,
    SelectableBackground: noBackground,
    SelectableBackgroundBorderless: noBackground,
    canUseNativeForeground: () => false,
});
/** How far a list at its top is pulled before it refreshes. */
const PULL = 80;
/**
 * A list pulled down at its top asks for a refresh; the browser's version only draws an empty box
 * for it, the first thing in the list. So the list is what is around that box.
 */
export const RefreshControl = ({ onRefresh, enabled = true, ...props }) => {
    const mark = React.useRef(null);
    const refresh = React.useRef(onRefresh);
    React.useEffect(() => {
        refresh.current = onRefresh;
    }, [onRefresh]);
    React.useEffect(() => {
        const list = mark.current?.parentElement?.parentElement;
        if (!list || !enabled)
            return undefined;
        let from = null;
        const start = (event) => {
            from = list.scrollTop <= 0 ? (event.touches[0]?.clientY ?? null) : null;
        };
        const end = (event) => {
            const to = event.changedTouches[0]?.clientY ?? 0;
            if (from !== null && to - from > PULL && list.scrollTop <= 0)
                refresh.current?.();
            from = null;
        };
        list.addEventListener('touchstart', start, { passive: true });
        list.addEventListener('touchend', end, { passive: true });
        return () => {
            list.removeEventListener('touchstart', start);
            list.removeEventListener('touchend', end);
        };
    }, [enabled]);
    return (_jsx(WebRefreshControl, { ...props, ref: undefined, children: _jsx(View, { ref: (view) => {
                mark.current = view;
            }, style: { display: 'contents' }, children: props.children }) }));
};
/** Android's text field keeps 4 of room at each side unless the app sets its own. */
const SIDES = [
    'padding',
    'paddingHorizontal',
    'paddingLeft',
    'paddingRight',
    'paddingStart',
    'paddingEnd',
];
const ENDS = ['padding', 'paddingVertical', 'paddingTop', 'paddingBottom', 'height'];
const Field = React.forwardRef(function TextInput({ style, ...props }, ref) {
    const own = StyleSheet.flatten(style);
    const lacks = (names) => !names.some((name) => name in own);
    const sides = lacks(SIDES) ? { paddingHorizontal: 4 } : null;
    const ends = lacks(ENDS) ? { paddingTop: 10, paddingBottom: 11 } : null;
    const field = React.useRef(null);
    const { inputMode, showSoftInputOnFocus } = props;
    const keyboardType = keyboardOf(inputMode, props.keyboardType);
    const opens = inputMode === undefined ? showSoftInputOnFocus : inputMode !== 'none';
    React.useEffect(() => {
        const refuse = (event) => {
            if (!takes(keyboardType, event.data))
                event.preventDefault();
        };
        const element = field.current;
        element?.addEventListener('beforeinput', refuse);
        return () => element?.removeEventListener('beforeinput', refuse);
    }, [keyboardType]);
    const both = React.useCallback((element) => {
        field.current = element;
        if (typeof ref === 'function')
            ref(element);
        else if (ref)
            ref.current = element;
    }, [ref]);
    return (_jsx(WebTextInput, { ref: both, ...props, showSoftInputOnFocus: opens, style: [sides, ends, style] }));
});
/** Which field has the focus: the browser's version leaves out one of its two names for it. */
export const TextInput = Object.assign(Field, {
    State: {
        ...WebTextInput.State,
        currentlyFocusedInput: () => WebTextInput.State.currentlyFocusedField(),
    },
});
