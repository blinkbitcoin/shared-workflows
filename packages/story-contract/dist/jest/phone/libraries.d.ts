/**
 * What the app gets in place of each native library: the virtual phone's version of it. Each
 * is made again on every app start, and reads the same phone.
 *
 * An app has some of these libraries and not others, so one that is not installed is left
 * out. An app's own stand-ins, for a library not named here, go in a setup file of its own.
 */
type Make = () => unknown;
export declare const LIBRARIES: Readonly<Record<string, Make>>;
/** Puts the phone behind each of these libraries the app has, and says which those are. */
export declare const standIn: (libraries?: Readonly<Record<string, Make>>) => string[];
export {};
