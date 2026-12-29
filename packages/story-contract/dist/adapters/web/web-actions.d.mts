import type { Action, FixtureParams } from '../../domain/ir.mts';
import type { SelectorStrategy } from '../../ports/selector-strategy.mts';
import type { WebDriver } from './web-driver.mts';
export type WebActionsDeps = {
    readonly driver: WebDriver;
    readonly selectors: SelectorStrategy;
    /** Runs a fixture and the flow that follows it. */
    readonly fixture: (name: string, params: FixtureParams) => Promise<void>;
};
export declare const webActions: (deps: WebActionsDeps) => ((action: Action) => Promise<void>);
