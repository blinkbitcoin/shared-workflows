// What every Expo app of this family adds to Expo's default Metro
// configuration: the worktree and .workflows blocks, and the two fixes a web export needs. It
// takes the configuration `getDefaultConfig` returned and changes it in place,
// so the app keeps calling Expo itself and this package needs no Expo import.
import path from 'node:path';

export interface MetroPresetOptions {
  /** False for an app with no web target: leaves the web fixes out. */
  web?: boolean;
}

/**
 * A Metro `resolveRequest`. Its context and resolution are Metro's own types, which this
 * package does not import, so they are left open: a resolver an app writes inline works on
 * its context as it likes.
 */
// biome-ignore lint/suspicious/noExplicitAny: Metro's types, not this package's
type ResolveRequest = (context: any, moduleName: string, platform: string | null) => any; // oxlint-disable-line typescript/no-explicit-any

/** A resolver of the app's own, whatever it declares its arguments to be. */
// biome-ignore lint/suspicious/noExplicitAny: Metro's types, not this package's
type AppResolveRequest = (...args: any[]) => any; // oxlint-disable-line typescript/no-explicit-any

/** The part of Expo's Metro configuration this preset reads and changes. */
export interface MetroConfigLike {
  projectRoot: string;
  resolver: {
    blockList?: RegExp | RegExp[] | undefined;
    assetExts: string[];
    resolveRequest?: ResolveRequest | null | undefined;
  };
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Claude Code's git worktrees under `.claude/worktrees/` are whole checkouts
 * of the repository, node_modules included, and Metro crawls everything under
 * the project root. Matched both project-relative (Expo's crawler prunes the
 * directory, like its own `ios/Pods` entry) and absolute, anchored to the
 * project root: a worktree's own root is itself under `.claude/worktrees/`,
 * so an unanchored pattern would block the whole app there.
 */
export const worktreeBlock = (projectRoot: string): RegExp =>
  new RegExp(`^(?:${escapeRegExp(projectRoot + path.sep)})?\\.claude[\\\\/]worktrees(?:[\\\\/]|$)`);

/**
 * Every CI job checks shared-workflows out under `.workflows/`: a whole
 * repository, not the app. Matched and anchored the same way as the worktrees.
 */
export const workflowsBlock = (projectRoot: string): RegExp =>
  new RegExp(`^(?:${escapeRegExp(projectRoot + path.sep)})?\\.workflows(?:[\\\\/]|$)`);

/**
 * `expo export --platform web` renders the routes in a Node bundle first
 * (web.output: 'static'). Under the `node` + `import` conditions, `tslib`
 * resolves to `tslib/modules/index.js`, which default-imports the UMD
 * `tslib.js`; Metro's interop leaves that default `undefined`, so rxjs (via
 * @apollo/client) crashes with "Cannot destructure property '__extends'".
 * Pinning the web resolution to tslib's ESM build exports the helpers
 * directly. Native bundles resolve tslib normally and are untouched.
 */
export const webResolveRequest =
  (defaultResolveRequest?: AppResolveRequest | null): ResolveRequest =>
  (context, moduleName, platform) => {
    const resolve: ResolveRequest = defaultResolveRequest ?? context.resolveRequest;
    if (platform === 'web' && moduleName === 'tslib') {
      return resolve(context, 'tslib/tslib.es6.mjs', platform);
    }
    return resolve(context, moduleName, platform);
  };

/**
 * @param config what `getDefaultConfig(__dirname)` from `expo/metro-config` returned
 * @returns the same configuration, changed
 */
export function withSharedMetroConfig<T extends MetroConfigLike>(
  config: T,
  { web = true }: MetroPresetOptions = {},
): T {
  config.resolver.blockList = [
    ...([] as RegExp[]).concat(config.resolver.blockList ?? []),
    worktreeBlock(config.projectRoot),
    workflowsBlock(config.projectRoot),
  ];
  if (web) {
    // expo-sqlite's web implementation (wa-sqlite) imports a .wasm file, which
    // is not a Metro asset extension by default.
    config.resolver.assetExts.push('wasm');
    config.resolver.resolveRequest = webResolveRequest(config.resolver.resolveRequest);
  }
  return config;
}
