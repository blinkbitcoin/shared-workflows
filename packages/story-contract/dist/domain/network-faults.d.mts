import type { FixtureParams } from './ir.mts';
import type { Rule } from './network-rules.mts';
/** Where the faults of a story take effect. */
export type Network = {
    /** The faults that are on, in the order they came on. */
    on(): readonly string[];
    /** Resolves once the app's requests are at rest (network-rules.mts, QUIET_MS). */
    quiet(): Promise<void>;
    /** Puts these faults, and no others, in effect. */
    turn(names: readonly string[], rules: readonly Rule[]): void;
};
/** The story proxy as that place. */
export declare const proxyNetwork: (proxy: {
    rules(next: readonly Rule[]): void;
    quiet(): Promise<void>;
}) => Network;
export type NetworkFaults = {
    /**
     * The network as a flow starts with it: whole, whatever the flow before left on, but for
     * the faults it asks for (comma-separated), which are then on before its login. That is the
     * only way to a fault the app must never have seen the other side of: what a request brought
     * once, the app keeps and shows.
     */
    readonly fromStart: (network: Network | null, asked: string | undefined) => void;
    /** The fixture: turns the fault `name` on or off (`on`: true or false). */
    readonly fixture: (network: Network | null) => (params: FixtureParams) => Promise<{
        readonly on: string;
    }>;
};
/** The faults an app's stories may turn on, each a rule for its requests. */
export declare const networkFaults: (faults: Readonly<Record<string, Rule>>) => NetworkFaults;
