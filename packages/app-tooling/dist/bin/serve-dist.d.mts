#!/usr/bin/env node
import { type Server } from 'node:http';
/** The file a request is answered with and its status; a path that cannot be decoded has none. */
export type RequestHit = {
    file: string;
    status: 200 | 404;
} | {
    file: null;
    status: 400;
};
export interface ServeOptions {
    dist: string;
    basePath: string;
    port: number;
}
/** Trailing slashes off, exactly one leading slash on; '' for the root. */
export declare function normalizeBasePath(raw: string | undefined): string;
/**
 * Maps a request path to a file under `dist`, or to the 404 page.
 * Returns { file, status } where file is absolute, null when the path is
 * outside the base path (Pages would serve another site there), or
 * { file: null, status: 400 } when the path is not valid percent-encoding.
 */
export declare function resolveRequest(dist: string, basePath: string, urlPath: string): RequestHit | null;
export declare function startServer({ dist, basePath, port }: ServeOptions): Server;
/**
 * Command-line entry: starts the server and returns 0 (the open server keeps
 * the process alive), or returns 1 when no port is configured or there is no
 * export to serve.
 */
export declare function main(argv?: string[], { env, cwd, start, log, error, }?: {
    env?: NodeJS.ProcessEnv;
    cwd?: string;
    start?: (options: ServeOptions) => unknown;
    log?: (line: string) => void;
    error?: (line: string) => void;
}): number;
