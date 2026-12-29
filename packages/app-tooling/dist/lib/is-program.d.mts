/**
 * Whether the module at `moduleUrl` is the program node was started with, given
 * the script path it was started with (`process.argv[1]`).
 */
export declare function isProgram(moduleUrl: string, scriptPath: string | undefined): boolean;
