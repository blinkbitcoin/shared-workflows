/** The stand-in for a library, strict in its named parts and in its main one. */
export declare const strictLibrary: (library: string, parts: Record<string, unknown>) => object;
/**
 * A file of React Native's own, by its path without the ending. Many a library asks for one that
 * only its code for phones uses, so asking is fine; reading, calling or drawing it is not.
 */
export declare const unknownModule: (file: string) => object;
