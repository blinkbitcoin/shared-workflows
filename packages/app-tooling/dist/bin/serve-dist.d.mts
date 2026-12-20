#!/usr/bin/env node
/** Trailing slashes off, exactly one leading slash on; '' for the root. */
export declare function normalizeBasePath(raw: any): any;
/**
 * Maps a request path to a file under `dist`, or to the 404 page.
 * Returns { file, status } where file is absolute, null when the path is
 * outside the base path (Pages would serve another site there), or
 * { file: null, status: 400 } when the path is not valid percent-encoding.
 */
export declare function resolveRequest(dist: any, basePath: any, urlPath: any): {
    file: null;
    status: number;
} | {
    file: string;
    status: number;
} | null;
export declare function startServer({ dist, basePath, port }: {
    basePath: any;
    dist: any;
    port: any;
}): import("node:http").Server<typeof import("node:http").IncomingMessage, typeof import("node:http").ServerResponse>;
/**
 * Command-line entry: starts the server and returns 0 (the open server keeps
 * the process alive), or returns 1 when no port is configured or there is no
 * export to serve.
 */
export declare function main(argv?: string[], { env, cwd, start, log, error }?: {
    cwd?: string | undefined;
    env?: NodeJS.ProcessEnv | undefined;
    error?: ((...data: any[]) => void) | undefined;
    log?: ((...data: any[]) => void) | undefined;
    start?: typeof startServer | undefined;
}): 0 | 1;
