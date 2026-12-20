/** The arguments that ask a program for its usage. */
export declare const HELP_FLAGS: string[];
/** Whether any argument asks for the usage. */
export declare function wantsHelp(argv: any): any;
/**
 * The leading `//` comment of a program's source, after its `#!` line, with the
 * comment markers taken off and trailing blank lines dropped.
 */
export declare function usage(source: any): string;
/**
 * When `argv` asks for help, prints the usage of the program at `moduleUrl`
 * (its `import.meta.url`) through `print`, one call without a trailing newline,
 * and returns true; otherwise prints nothing and returns false. The caller
 * returns 0 on true.
 */
export declare function answerHelp(argv: any, moduleUrl: any, print: any): boolean;
