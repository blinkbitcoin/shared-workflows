declare const _default: {
    isSupported: () => Promise<boolean>;
    isEnabled: () => Promise<boolean>;
    start: () => Promise<void>;
    cancelTechnologyRequest: () => Promise<void>;
};
export default _default;
export declare const NfcTech: {
    Ndef: string;
};
export declare const Ndef: {};
