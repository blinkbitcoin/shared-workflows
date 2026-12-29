declare const at: (ok: (p: object) => void) => void;
declare const _default: {
    setRNConfiguration: () => void;
    requestAuthorization: (ok?: () => void) => void | undefined;
    getCurrentPosition: typeof at;
    watchPosition: (ok: (p: object) => void) => number;
    clearWatch: () => void;
    stopObserving: () => void;
};
export default _default;
