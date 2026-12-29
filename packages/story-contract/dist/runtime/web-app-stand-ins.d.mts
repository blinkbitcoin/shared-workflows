export declare const PAGE: string;
/** A file of the page's, by the name it has in the sources. */
export declare const pageFile: (name: string, built?: boolean) => string;
export declare const isAssetRegistry: (name: string) => boolean;
export type StandInOptions = {
    /** The app's root directory, absolute. */
    readonly rootDir: string;
    /** The app's index module, absolute, and what runs before it; none for nothing. */
    readonly index: string;
    readonly setup?: string;
    /** The app's own stand-ins: a module's name, and the file, absolute. */
    readonly standIns: Readonly<Record<string, string>>;
    /** Libraries that are told they run on Android, beside those that always are. */
    readonly toldAndroid: readonly string[];
};
type StandInFor = (name: string, from: string) => string | null;
/** The file that stands in for a module, or null to look for it as usual. */
export declare const standInsFor: (options: StandInOptions) => StandInFor;
export {};
