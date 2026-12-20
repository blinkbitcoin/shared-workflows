/** The absolute path a relative specifier names from an absolute directory. */
export declare const resolvePath: (directory: string, specifier: string) => string;
/** A relative import specifier from an absolute directory to an absolute file. */
export declare const relativeSpecifier: (directory: string, target: string) => string;
/** The directory of an absolute file. */
export declare const directoryOf: (file: string) => string;
export declare const baseName: (file: string) => string;
