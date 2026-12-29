import { type ExecFn, type RunnerProvider } from '../provider.mts';
export type LocalProviderOptions = {
    readonly exec?: ExecFn;
    readonly shell?: string;
    readonly devices?: readonly string[];
};
/**
 * Local parallel runner provider.
 * Allocates from a pool of local device serials (e.g. `['emulator-5554', 'emulator-5556']`)
 * or synthetic worker slots (`local-1`, `local-2`, ...) and runs each shard command with
 * `SHARD_ID`, `SHARD_INDEX`, `SHARD_SLICES`, `SHARD_FLOWS`, and optional `ANDROID_SERIAL`.
 */
export declare const createLocalProvider: (options?: LocalProviderOptions) => RunnerProvider;
