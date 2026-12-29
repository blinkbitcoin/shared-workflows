import type { FixtureParams } from '../../domain/ir.mts';
import type { ExclusiveFixture } from '../../domain/web-config.mts';
import type { FileSystem } from '../../ports/file-system.mts';
import type { FlowRunner } from '../../ports/flow-runner.mts';
import type { SelectorStrategy } from '../../ports/selector-strategy.mts';
import type { WebPhone } from '../../ports/web-phone.mts';
/** A browser that hands out phones. */
export type PhoneShop = {
    phone(): WebPhone;
    close(): Promise<void>;
};
export type WebRunnerOptions = {
    readonly fs: FileSystem;
    readonly selectors: SelectorStrategy;
    readonly shop: () => Promise<PhoneShop>;
    /** Asks the fixture service for a fixture; answers what it answered. */
    readonly ask: (name: string, params: FixtureParams) => Promise<unknown>;
    /** The Maestro flow each fixture is followed by, by fixture name (`contract.fixtureFlows`). */
    readonly fixtureFlows: Readonly<Record<string, string>>;
    readonly workers: number;
    /** Flows with one of these fixtures are played one at a time, after the rest. */
    readonly exclusive: readonly ExclusiveFixture[];
    /** Where a red flow's picture, texts and log are kept, under its name. */
    readonly artifacts: string;
    /** Where a picture of every screen a story checks is kept, under its name; null: nowhere. */
    readonly shots: string | null;
    /** Where the runner puts each address a page was kept from. */
    readonly refused: Set<string>;
};
export declare const webFlowRunner: (options: WebRunnerOptions) => FlowRunner;
