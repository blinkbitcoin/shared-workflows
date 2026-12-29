import type { Shard } from './sharding.mts';
export type ExecResult = {
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
};
export type ExecOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly cwd?: string;
};
export type ExecFn = (cmd: string, args: readonly string[], options?: ExecOptions) => Promise<ExecResult>;
export type RunnerInstance = {
    readonly id: string;
    readonly provider: string;
    readonly meta: Readonly<Record<string, unknown>>;
};
/** What a provider is asked for; a provider of machines may read the last two. */
export type ProvisionSpec = {
    readonly shardId: string;
    readonly index: number;
    readonly machineType?: string;
    readonly duration?: string;
};
export type ShardResult = {
    readonly shardId: string;
    readonly instanceId: string | null;
    readonly passed: boolean;
    readonly exitCode: number;
    readonly stdout: string;
    readonly stderr: string;
};
export type RunnerProvider = {
    readonly name: string;
    provision(spec: ProvisionSpec): Promise<RunnerInstance>;
    run(instance: RunnerInstance, shard: Shard, command: string): Promise<ShardResult>;
    destroy(instance: RunnerInstance): Promise<void>;
};
export type ProviderRegistry = {
    register(provider: RunnerProvider): void;
    /** The provider of that name; throws, naming the known ones, when there is none. */
    get(name: string): RunnerProvider;
    list(): string[];
};
/** Default process executor wrapping `child_process.execFile`. */
export declare const defaultExec: ExecFn;
/** What a shard's command came to, as every provider reports it. */
export declare const shardResult: (instance: RunnerInstance, shard: Shard, { code, stdout, stderr }: ExecResult) => ShardResult;
/**
 * Registry of pluggable runner providers (`namespace`, `local`, or any custom adapter).
 * Every provider implements `{ name, provision(spec), run(instance, shard, command), destroy(instance) }`.
 */
export declare const createProviderRegistry: (providers?: readonly RunnerProvider[]) => ProviderRegistry;
