import type { CliArgs } from './args.mts';
import type { Prepared } from './contract-commands.mts';
import type { Runtime } from './runtime.mts';
export declare const RUN_FILE = "run.json";
/** Where the last run kept what its red flows left, one folder per variant. */
export declare const ARTIFACTS_DIR = "run-artifacts";
/** Runs the prepared variants and fails when any is red. */
export declare const executeRun: (args: CliArgs, runtime: Runtime, prepared: Prepared) => Promise<void>;
