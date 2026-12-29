/** A port variable that is not a port; a program exits 2 on one. */
export declare class PortError extends Error {
}
export interface Service {
    offset: number;
    env: string;
    what: string;
}
export interface PortTable {
    base?: number;
    services?: Record<string, Service>;
    apiPath?: string;
}
export type Ports = {
    base: number;
    metro: number;
    mockApi: number;
    webPreview: number;
} & Record<string, number>;
/** The environment variables the ports are read from. */
type Environment = Record<string, string | undefined>;
export declare const BASE_VAR = "APP_PORT_BASE";
export declare const BASE_DEFAULT = 8080;
/** key -> { offset from the base, its own override variable, what listens there } */
export declare const SERVICES: Record<string, Service>;
/** The mock API endpoint on that port: what `EXPO_PUBLIC_API_URL` points at in dev. */
export declare const mockApiUrl: (port: number, apiPath?: string) => string;
/**
 * A port from one variable: unset or empty means the fallback; anything else
 * must be a real port number, so a typo fails here rather than as a server
 * that silently never comes up.
 */
export declare const portFrom: (name: string, value: string | undefined, fallback: number) => number;
/** The base port from the environment (validated), else the default. */
export declare const baseFrom: (env: Environment, fallback?: number) => number;
/**
 * Where a per-worktree base can land: WORKTREE_BASE_SLOTS blocks of
 * WORKTREE_BASE_STEP ports from WORKTREE_BASE_FIRST, room for offsets up to +9 each,
 * and all below 49152, where macOS and Windows hand out ephemeral ports.
 */
export declare const WORKTREE_BASE_FIRST = 20000;
export declare const WORKTREE_BASE_STEP = 10;
export declare const WORKTREE_BASE_SLOTS = 2900;
/**
 * The base of the checkout at `root` (an absolute path): one folder always gets the
 * same base, and two folders different ones unless their hashes share a block (one
 * chance in WORKTREE_BASE_SLOTS for a pair).
 */
export declare const worktreeBase: (root: string) => number;
/**
 * The base when APP_PORT_BASE is unset: the app's own `ports.base` if it names one;
 * else, off CI and given the checkout's root, that checkout's worktreeBase; else 8080.
 */
export declare const defaultBase: (env: Environment, table?: PortTable, root?: string | undefined) => number;
/**
 * Every service's port: its own override variable if set, else base + offset.
 *
 * @param root the checkout's folder, for its per-worktree default base
 */
export declare const resolvePorts: (env: Environment, table?: PortTable, root?: string | undefined) => Ports;
/**
 * Shell `export` lines for every derived value, which a Makefile's run targets
 * and the e2e scripts eval. `EXPO_PUBLIC_API_URL` is in here when there is a
 * mock API, and deliberately NOT something a mise config should export: Expo
 * bakes it into the bundle, so the committed dotenv value has to stay the
 * default a bare `expo start` picks up. `RCT_METRO_PORT` is what `expo run:ios`
 * and `expo run:android` bake into the native debug app as its dev-server port.
 */
export declare const envLines: (env: Environment, table?: PortTable, root?: string | undefined) => string[];
/** The human table `ports` prints with no argument. */
export declare const tableLines: (env: Environment, table?: PortTable, root?: string | undefined) => string[];
export {};
