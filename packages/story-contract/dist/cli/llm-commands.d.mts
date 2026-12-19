import type { CliArgs } from './args.mts';
import { type Prepared } from './contract-commands.mts';
import type { Runtime } from './runtime.mts';
declare const proposeCommand: (args: CliArgs, runtime: Runtime) => Promise<void>;
/** Step definitions and overrides for the prepared variants' pending patterns, for review. */
export declare const proposeSteps: (args: CliArgs, runtime: Runtime, prepared: Prepared) => Promise<void>;
/** The operand is relative to where the command was typed (pnpm's INIT_CWD), not --dir. */
declare const acceptCommand: (args: CliArgs, runtime: Runtime) => Promise<void>;
export declare const LLM_COMMANDS: {
    readonly propose: typeof proposeCommand;
    readonly accept: typeof acceptCommand;
    readonly run: (args: CliArgs, runtime: Runtime) => Promise<void>;
};
export {};
