import { type CliArgs } from './args.mts';
import type { Runtime } from './runtime.mts';
export type Command = (args: CliArgs, runtime: Runtime) => Promise<void>;
/** Runs the CLI and answers its exit code: 0 done or skipped, 1 failed, 2 misused. */
export declare const runCli: (argv: readonly string[], runtime: Runtime) => Promise<number>;
