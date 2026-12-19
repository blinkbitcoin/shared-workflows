import type { FixtureResult } from '../ports/fixture-handlers.mts';
import type { Logger } from '../ports/logger.mts';
import type { CoverageStore } from './coverage-store.mts';
export type CoverageCollector = {
    story(body: unknown): Promise<FixtureResult>;
    coverage(body: unknown): Promise<FixtureResult>;
};
/** Settles after the given milliseconds. */
export type Wait = (ms: number) => Promise<void>;
/** Longer than the app waits between sends, so a setup's last counters are in. */
export declare const SETTLE_MS = 3000;
/** Starts collecting afresh: what an earlier run left is cleared first. */
export declare const startCoverageCollector: (store: CoverageStore, logger: Logger, wait: Wait) => Promise<CoverageCollector>;
