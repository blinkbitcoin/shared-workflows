import { type ProviderRegistry } from '../provider.mts';
import { type DiscoveredFlow } from '../sharding.mts';
/** The program's terminal, the reader of a flows directory, and the providers (default: ours). */
type Io = {
    readonly stdout: (line: string) => void;
    readonly stderr: (line: string) => void;
    readonly discover: (flowsDir: string) => DiscoveredFlow[];
    readonly registry?: ProviderRegistry;
};
/** What a test puts in place of the real ones. */
export type Dependencies = Partial<Io>;
export declare const USAGE = "Usage:\n  shard-runner plan --flows <dir> [--by family|namespace|area|group] [--shards N] [--namespaces a,b] [--areas a,b] [--groups a,b] [--ids a,b]\n  shard-runner run --provider <namespace|local> --flows <dir> --cmd <shell-cmd> [--by family|namespace|area|group] [--shards N] [--concurrency N] [--devices a,b] [--machine-type type] [--duration 60m]";
/** The whole program: the exit code for the arguments after `shard-runner`. */
export declare const runCli: (argv: readonly string[], deps?: Dependencies) => Promise<number>;
export {};
