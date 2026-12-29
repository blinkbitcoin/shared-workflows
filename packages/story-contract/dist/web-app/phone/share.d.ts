type Options = {
    title?: string;
    subject?: string;
    message?: string;
    filename?: string;
    url?: string;
    failOnCancel?: boolean;
};
declare const _default: {
    open: (options: Options) => Promise<{
        success: boolean;
        dismissedAction: boolean;
        message: string;
    }>;
};
export default _default;
