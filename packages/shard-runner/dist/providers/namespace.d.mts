import { type ExecFn, type RunnerProvider } from '../provider.mts';
export type NamespaceProviderOptions = {
    readonly exec?: ExecFn;
    readonly bin?: string;
    readonly machineType?: string;
    readonly duration?: string;
    readonly purposePrefix?: string;
    readonly createArgs?: readonly string[];
};
/**
 * Namespace.so (`nsc`) on-demand runner provider.
 * Provisions ephemeral cloud instances via `nsc create`, executes shard commands over
 * `nsc ssh`, and always tears down via `nsc destroy`.
 */
export declare const createNamespaceProvider: (options?: NamespaceProviderOptions) => RunnerProvider;
