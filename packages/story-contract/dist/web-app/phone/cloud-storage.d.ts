export declare const CloudStorageProvider: {
    ICloud: string;
    GoogleDrive: string;
};
export declare const CloudStorageScope: {
    AppData: string;
    Documents: string;
};
/** Made with `new`, which gives back what a function returns when that is an object. */
export declare function CloudStorage(): {
    isCloudAvailable: () => Promise<boolean>;
    setProviderOptions: () => void;
};
export default CloudStorage;
