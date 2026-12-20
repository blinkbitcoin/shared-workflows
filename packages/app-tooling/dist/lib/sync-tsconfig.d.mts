export declare const TSCONFIG = "tsconfig.json";
/** JSON with comments and trailing commas, as TypeScript reads a tsconfig, parsed. */
export declare function parseTsconfig(text: any): any;
/** Each step TypeScript 7 needs in the tsconfig.json at `root`, one line each; none when there is no file. */
export declare function tsconfigManual(root: any, io: any): string[];
