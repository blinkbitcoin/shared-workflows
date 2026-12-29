// Every port an app's local services listen on, derived from one base: the base
// plus a fixed offset per service, each with its own override variable. One
// producer, so `APP_PORT_BASE=8090 make dev` moves everything at once.
//
// Two checkouts side by side never collide even when nobody sets the base: off CI,
// an unset base is derived from the checkout's own folder (worktreeBase), so every
// worktree, and every agent working in one, gets its own stable block of ports. CI
// keeps the plain default, the ports the shared E2E workflow reverses.
//
// The family's table is Metro at base+1 (8081 is Expo's own default, and the
// dev-client deep link assumes it, so the default base leaves every existing
// instruction true), the mock API at +2 and the static web preview at +3. An
// app with other services names its own table in `app-tooling.json`.
import { createHash } from 'node:crypto';

/** A port variable that is not a port; a program exits 2 on one. */
export class PortError extends Error {}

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

export type Ports = { base: number; metro: number; mockApi: number; webPreview: number } & Record<string, number>;

/** The environment variables the ports are read from. */
type Environment = Record<string, string | undefined>;

export const BASE_VAR: string = 'APP_PORT_BASE';
export const BASE_DEFAULT: number = 8080;

/** key -> { offset from the base, its own override variable, what listens there } */
export const SERVICES: Record<string, Service> = {
  metro: { offset: 1, env: 'METRO_PORT', what: 'Metro / the Expo dev server' },
  mockApi: { offset: 2, env: 'MOCK_API_PORT', what: 'the mock API' },
  webPreview: { offset: 3, env: 'WEB_PREVIEW_PORT', what: 'the static web preview' },
};

/** The mock API endpoint on that port: what `EXPO_PUBLIC_API_URL` points at in dev. */
export const mockApiUrl = (port: number, apiPath = '/graphql'): string => `http://localhost:${port}${apiPath}`;

/**
 * A port from one variable: unset or empty means the fallback; anything else
 * must be a real port number, so a typo fails here rather than as a server
 * that silently never comes up.
 */
export const portFrom = (name: string, value: string | undefined, fallback: number): number => {
  if (value === undefined || value === '') return fallback;
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
    throw new PortError(`${name} must be a port number (1-65535), got ${JSON.stringify(value)}`);
  }
  return Number(value);
};

/** The base port from the environment (validated), else the default. */
export const baseFrom = (env: Environment, fallback = BASE_DEFAULT): number =>
  portFrom(BASE_VAR, env[BASE_VAR], fallback);

/**
 * Where a per-worktree base can land: WORKTREE_BASE_SLOTS blocks of
 * WORKTREE_BASE_STEP ports from WORKTREE_BASE_FIRST, room for offsets up to +9 each,
 * and all below 49152, where macOS and Windows hand out ephemeral ports.
 */
export const WORKTREE_BASE_FIRST: number = 20000;
export const WORKTREE_BASE_STEP: number = 10;
export const WORKTREE_BASE_SLOTS: number = 2900;

/**
 * The base of the checkout at `root` (an absolute path): one folder always gets the
 * same base, and two folders different ones unless their hashes share a block (one
 * chance in WORKTREE_BASE_SLOTS for a pair).
 */
export const worktreeBase = (root: string): number => {
  const slot = createHash('sha256').update(root).digest().readUInt32BE(0) % WORKTREE_BASE_SLOTS;
  return WORKTREE_BASE_FIRST + slot * WORKTREE_BASE_STEP;
};

/** A CI run keeps the plain default: the shared E2E workflow reverses those ports. */
const onCi = (env: Environment) => !['', '0', 'false', undefined].includes(env.CI);

/**
 * The base when APP_PORT_BASE is unset: the app's own `ports.base` if it names one;
 * else, off CI and given the checkout's root, that checkout's worktreeBase; else 8080.
 */
export const defaultBase = (env: Environment, table: PortTable = {}, root: string | undefined = undefined): number => {
  if (table.base !== undefined) return table.base;
  if (root !== undefined && !onCi(env)) return worktreeBase(root);
  return BASE_DEFAULT;
};

/**
 * Every service's port: its own override variable if set, else base + offset.
 *
 * @param root the checkout's folder, for its per-worktree default base
 */
export const resolvePorts = (env: Environment, table: PortTable = {}, root: string | undefined = undefined): Ports => {
  const services = table.services ?? SERVICES;
  const base = baseFrom(env, defaultBase(env, table, root));
  const ports: Record<string, number> = { base };
  for (const [key, { offset, env: name }] of Object.entries(services)) {
    ports[key] = portFrom(name, env[name], base + offset);
  }
  return ports as Ports;
};

/**
 * Shell `export` lines for every derived value, which a Makefile's run targets
 * and the e2e scripts eval. `EXPO_PUBLIC_API_URL` is in here when there is a
 * mock API, and deliberately NOT something a mise config should export: Expo
 * bakes it into the bundle, so the committed dotenv value has to stay the
 * default a bare `expo start` picks up. `RCT_METRO_PORT` is what `expo run:ios`
 * and `expo run:android` bake into the native debug app as its dev-server port.
 */
export const envLines = (env: Environment, table: PortTable = {}, root: string | undefined = undefined): string[] => {
  const services = table.services ?? SERVICES;
  const ports = resolvePorts(env, table, root);
  return [
    `export ${BASE_VAR}=${ports.base}`,
    ...Object.entries(services).map(([key, { env: name }]) => `export ${name}=${ports[key]}`),
    ...('metro' in services ? [`export RCT_METRO_PORT=${ports.metro}`] : []),
    ...('mockApi' in services ? [`export EXPO_PUBLIC_API_URL=${mockApiUrl(ports.mockApi, table.apiPath)}`] : []),
  ];
};

/** The human table `ports` prints with no argument. */
export const tableLines = (env: Environment, table: PortTable = {}, root: string | undefined = undefined): string[] => {
  const services = table.services ?? SERVICES;
  const ports = resolvePorts(env, table, root);
  const fallback = defaultBase(env, table, root);
  const why =
    table.base === undefined && fallback !== BASE_DEFAULT
      ? `default ${fallback}, this worktree's`
      : `default ${fallback}`;
  return [
    `${BASE_VAR}=${ports.base} (${why})`,
    ...Object.entries(services).map(
      ([key, { offset, env: name, what }]) => `  ${String(ports[key]).padEnd(6)} base+${offset}  ${name}  ${what}`,
    ),
  ];
};
