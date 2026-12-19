/** What one call of a CLI gets: files in its working directory, and the prompt itself. */
export type CliCall = {
    /** The working directory: a new, empty temp directory. */
    readonly cwd: string;
    readonly prompt: string;
    readonly promptFile: string;
    readonly schema: string;
    readonly schemaFile: string;
    readonly outputFile: string;
    /** The screenshots, copied into the working directory. */
    readonly images: readonly string[];
};
/** Signed in: a command whose output says so, or a credentials file the CLI keeps. */
export type Probe = {
    readonly kind: 'command';
    readonly args: readonly string[];
    readonly signedIn: RegExp;
} | {
    readonly kind: 'file';
    readonly path: string;
};
export type CliProviderSpec = {
    readonly name: string;
    readonly command: string;
    /** The model asked for, or null for the CLI's own default. */
    readonly model: string | null;
    readonly probe: Probe;
    /** How screenshots reach the model: a flag per file, the CLI's read-only Read tool, or not. */
    readonly images: 'flag' | 'read-tool' | 'none';
    readonly args: (call: CliCall) => readonly string[];
    /** Whether the prompt goes on stdin. */
    readonly stdin: boolean;
    /** Where the JSON is: stdout or the output file, then the keys to try, in order. */
    readonly output: {
        readonly from: 'stdout' | 'file';
        readonly keys: readonly string[];
    };
    /** Variables set for the CLI, so it bills the subscription and not an API key. */
    readonly env: Readonly<Record<string, string>>;
};
export declare const CLI_PROVIDERS: readonly CliProviderSpec[];
