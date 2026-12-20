import { type ImportConfig } from '../domain/config.mts';
import { type ContractConfig } from '../domain/contract-config.mts';
import { type CliArgs } from './args.mts';
import type { Runtime } from './runtime.mts';
export type LoadedConfig = {
    readonly config: ImportConfig;
    readonly outputDir: string;
    /** The `contract` section with its paths made absolute, or null when there is none. */
    readonly contract: ContractConfig | null;
    /** The config module's directory, which its relative paths start from. */
    readonly base: string;
};
/** A module's default export; a module that does not load is a config error naming it. */
export declare const loadDefault: (runtime: Runtime, file: string) => Promise<unknown>;
/** Loads the consumer's config module; the paths in it are relative to the module. */
export declare const loadConfig: (runtime: Runtime, configPath: string) => Promise<LoadedConfig>;
/** The config `--config` names; every command but help needs one. */
export declare const configOf: (args: CliArgs, runtime: Runtime) => Promise<LoadedConfig>;
