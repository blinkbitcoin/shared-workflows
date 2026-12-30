import type { CliArgs } from './args.mts';
import type { Running } from './contract-commands.mts';
import type { Runtime } from './runtime.mts';
export declare const WEB_RUN_FILE = "run-web.json";
export declare const WEB_ARTIFACTS_DIR = "run-web-artifacts";
export declare const WEB_SHOTS_DIR = "web-shots";
export declare const executeWebRun: (args: CliArgs, runtime: Runtime, { contract, outcomes, every, leftOut }: Running) => Promise<void>;
