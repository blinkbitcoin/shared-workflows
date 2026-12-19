import type { FixtureResult } from '../ports/fixture-handlers.mts';
import type { Logger } from '../ports/logger.mts';
/** Answers a request body; a `fixture` error refuses the request. */
export type FixtureEndpoint = (body: unknown) => Promise<FixtureResult>;
/** The endpoints by route (`/fixture`). */
export type FixtureRoutes = Readonly<Record<string, FixtureEndpoint>>;
export type FixtureServer = {
    /** Where flows reach it: `http://127.0.0.1:<port>`. */
    readonly url: string;
    close(): Promise<void>;
};
/** Starts the service on the port (0 picks a free one). */
export declare const startFixtureServer: (routes: FixtureRoutes, logger: Logger, port: number) => Promise<FixtureServer>;
