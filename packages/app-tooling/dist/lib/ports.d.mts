/** A port variable that is not a port; a program exits 2 on one. */
export declare class PortError extends Error {
}
export declare const BASE_VAR = "APP_PORT_BASE";
export declare const BASE_DEFAULT = 8080;
/** key -> { offset from the base, its own override variable, what listens there } */
export declare const SERVICES: {
    metro: {
        offset: number;
        env: string;
        what: string;
    };
    mockApi: {
        offset: number;
        env: string;
        what: string;
    };
    webPreview: {
        offset: number;
        env: string;
        what: string;
    };
};
/** The mock API endpoint on that port: what `EXPO_PUBLIC_API_URL` points at in dev. */
export declare const mockApiUrl: (port: any, apiPath?: string) => string;
/**
 * A port from one variable: unset or empty means the fallback; anything else
 * must be a real port number, so a typo fails here rather than as a server
 * that silently never comes up.
 */
export declare const portFrom: (name: any, value: any, fallback: any) => any;
/** The base port from the environment (validated), else the default. */
export declare const baseFrom: (env: any, fallback?: number) => any;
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
export declare const worktreeBase: (root: any) => number;
/**
 * The base when APP_PORT_BASE is unset: the app's own `ports.base` if it names one;
 * else, off CI and given the checkout's root, that checkout's worktreeBase; else 8080.
 */
export declare const defaultBase: (env: any, table?: {}, root?: undefined) => any;
/**
 * Every service's port: its own override variable if set, else base + offset.
 *
 * @param {Record<string, string | undefined>} env
 * @param {{ base?: number, services?: typeof SERVICES }} [table]
 * @param {string} [root] the checkout's folder, for its per-worktree default base
 */
export declare const resolvePorts: (env: any, table?: {}, root?: undefined) => {
    base: any;
};
/**
 * Shell `export` lines for every derived value, which a Makefile's run targets
 * and the e2e scripts eval. `EXPO_PUBLIC_API_URL` is in here when there is a
 * mock API, and deliberately NOT something a mise config should export: Expo
 * bakes it into the bundle, so the committed dotenv value has to stay the
 * default a bare `expo start` picks up. `RCT_METRO_PORT` is what `expo run:ios`
 * and `expo run:android` bake into the native debug app as its dev-server port.
 */
export declare const envLines: (env: any, table?: {}, root?: undefined) => string[];
/** The human table `ports` prints with no argument. */
export declare const tableLines: (env: any, table?: {}, root?: undefined) => string[];
