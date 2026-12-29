/** Each package, and the oldest version that will do. */
export declare const NEEDS: Readonly<Record<string, string>>;
/** Fails naming everything the app lacks, or has in too old a version. */
export declare const checkNeeds: (rootDir: string) => void;
