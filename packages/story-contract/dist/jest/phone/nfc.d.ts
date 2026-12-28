type Answer = (error: unknown, result?: unknown) => void;
/**
 * The phone's NFC reader: the native module react-native-nfc-manager speaks to. The library
 * itself runs as it is, so its errors and how it reads a card's text are its own. The words
 * here are those of the library's native code: NfcManager.java and NfcErrorCodes.java on
 * Android, RNNfcManager.swift and RNNfcSessionDelegateProxy.swift on an iPhone.
 *
 * While an iPhone reads, its own sheet is over the app until the app ends the read or the person
 * taps its button, the only way out it has; Android shows nothing. Not simulated: an iPhone gives up by itself after a minute,
 * and tells the app of a sheet that closed, which this app does not listen for.
 */
export declare const nfcModule: () => {
    onDiscoverTag: undefined;
    onDiscoverBackgroundTag: undefined;
    onSessionClosed: undefined;
    onStateChanged: undefined;
    addListener: () => void;
    removeListeners: () => void;
    isSupported: (_technology: string, answer: Answer) => void;
    isEnabled: (answer: Answer) => void;
    start: (answer: Answer) => void;
    hasTagEventRegistration: (answer: Answer) => void;
    registerTagEvent: (_options: unknown, answer: Answer) => void;
    unregisterTagEvent: (answer: Answer) => void;
    requestTechnology: ([technology]: string[], options: {
        alertMessage: string;
    }, answer: Answer) => void;
    getTag: (_readNdef: boolean, answer: Answer) => void;
    cancelTechnologyRequest: (answer: Answer) => void;
};
export {};
