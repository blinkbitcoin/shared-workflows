import { type CliArgs } from './args.mts';
import type { Running } from './contract-commands.mts';
import type { Runtime } from './runtime.mts';
export declare const JEST_RUN_FILE = "run-jest.json";
export declare const executeJestRun: (args: CliArgs, runtime: Runtime, running: Running) => Promise<void>;
