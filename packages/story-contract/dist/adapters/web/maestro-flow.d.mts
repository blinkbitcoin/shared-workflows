import type { FixtureParams } from '../../domain/ir.mts';
import type { FileSystem } from '../../ports/file-system.mts';
import type { WebDriver } from './web-driver.mts';
export type FlowContext = {
    readonly driver: WebDriver;
    readonly fs: FileSystem;
    /** What each fixture answered: `output.<fixture>` in a flow. */
    readonly output: Readonly<Record<string, unknown>>;
    /** Asks the fixture service, as the fixture script does; the flow runs its own file after. */
    readonly ask: (name: string, params: FixtureParams) => Promise<void>;
};
/** Runs the commands of a flow file: its YAML document that is a list. */
export declare const runMaestroFlow: (file: string, context: FlowContext) => Promise<void>;
