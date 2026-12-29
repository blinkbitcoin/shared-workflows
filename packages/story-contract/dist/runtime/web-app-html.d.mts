import { type PageSettings } from '../domain/web-app.mts';
export type PageFonts = {
    /** The app's own fonts: the family it asks for, and the file. */
    readonly families: Readonly<Record<string, string>>;
    /** The families text is set in, inside which Android draws its own emoji. */
    readonly text: readonly string[];
};
/** The font files the page asks for. */
export declare const fontFiles: (fonts: PageFonts) => string[];
export declare const pageHtml: (settings: PageSettings, fonts: PageFonts) => string;
