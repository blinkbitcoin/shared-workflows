import type { FixtureParams } from '../../domain/ir.mts';
/** Where the fixture service listens unless told (`story-contract fixtures`). */
export declare const FIXTURES_URL = "http://127.0.0.1:4010";
/** Asks the fixture service for a fixture, as the fixture script does from a phone's flow. */
export declare const fixtureClient: (url: string, request: typeof fetch) => (name: string, params: FixtureParams) => Promise<unknown>;
