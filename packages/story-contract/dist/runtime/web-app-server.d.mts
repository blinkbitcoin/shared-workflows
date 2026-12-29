import { type Server } from 'node:http';
export type ServedApp = {
    readonly rootDir: string;
    /** The page itself. */
    readonly html: string;
    /** The bundle it loads. */
    readonly bundle: string;
    /** Folders the fonts are in, absolute; the first that has one is taken. */
    readonly fontFolders: readonly string[];
    /** Files the app asks for by an address of its own: the path, and the file, absolute. */
    readonly files: Readonly<Record<string, string>>;
    /** The port of the story proxy, or of the backend itself. */
    readonly backend: number;
    /** The kinds of file the bundle's assets are, by their extension: Metro's `assetExts`. */
    readonly assetTypes: readonly string[];
    /** Fields the backend under test does not have (../domain/absent-fields.mts). */
    readonly absent: readonly string[];
    /** What the app answers in the backend's place to a GraphQL request, or a promise of it; null
     * or undefined for none. */
    readonly answer: (body: string) => unknown;
};
/** Where a font is, or null when none of the folders has it. */
export declare const fontFile: (folders: readonly string[], name: string) => string | null;
export declare const webServer: (app: ServedApp) => Server;
