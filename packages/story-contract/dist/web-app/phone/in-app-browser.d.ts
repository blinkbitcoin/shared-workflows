type Answer = {
    type: 'cancel' | 'dismiss';
    message?: string;
};
declare const browser: {
    isAvailable: () => Promise<boolean>;
    open: (url: string) => Promise<Answer>;
    close: () => void;
};
export default browser;
export declare const InAppBrowser: {
    isAvailable: () => Promise<boolean>;
    open: (url: string) => Promise<Answer>;
    close: () => void;
};
