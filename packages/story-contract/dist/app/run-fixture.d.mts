import type { FixtureParams } from '../domain/ir.mts';
import type { FixtureHandlers, FixtureResult } from '../ports/fixture-handlers.mts';
export type FixtureRequest = {
    readonly name: string;
    readonly params: FixtureParams;
};
/** The request in a body, or a fixture error saying what is wrong with it. */
export declare const parseFixtureRequest: (body: unknown) => FixtureRequest;
/** Runs the named fixture; one the consumer does not have fails, listing those it does. */
export declare const runFixture: (handlers: FixtureHandlers, { name, params }: FixtureRequest) => Promise<FixtureResult>;
/** A fixtures module's default export, checked: an object of functions, at least one. */
export declare const fixtureHandlersOf: (file: string, raw: unknown) => FixtureHandlers;
