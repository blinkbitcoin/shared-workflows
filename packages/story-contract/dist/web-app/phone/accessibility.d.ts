declare const nothing: (..._told: unknown[]) => void;
declare const off: () => Promise<boolean>;
/** React Native's AccessibilityInfo as such a phone answers it. */
export declare const withoutScreenReader: <Info extends object>(web: Info) => Info & {
    isScreenReaderEnabled: typeof off;
    isAccessibilityServiceEnabled: typeof off;
    sendAccessibilityEvent: typeof nothing;
    setAccessibilityFocus: typeof nothing;
};
export {};
