export interface MetroPresetOptions {
    /** False for an app with no web target: leaves the web fixes out. */
    web?: boolean;
}
/**
 * A Metro `resolveRequest`. Its context and resolution are Metro's own types, which this
 * package does not import, so they are left open: a resolver an app writes inline works on
 * its context as it likes.
 */
type ResolveRequest = (context: any, moduleName: string, platform: string | null) => any;
/** A resolver of the app's own, whatever it declares its arguments to be. */
type AppResolveRequest = (...args: any[]) => any;
/** The part of Expo's Metro configuration this preset reads and changes. */
export interface MetroConfigLike {
    projectRoot: string;
    resolver: {
        blockList?: RegExp | RegExp[] | undefined;
        assetExts: string[];
        resolveRequest?: ResolveRequest | null | undefined;
    };
}
/**
 * Claude Code's git worktrees under `.claude/worktrees/` are whole checkouts
 * of the repository, node_modules included, and Metro crawls everything under
 * the project root. Matched both project-relative (Expo's crawler prunes the
 * directory, like its own `ios/Pods` entry) and absolute, anchored to the
 * project root: a worktree's own root is itself under `.claude/worktrees/`,
 * so an unanchored pattern would block the whole app there.
 */
export declare const worktreeBlock: (projectRoot: string) => RegExp;
/**
 * Every CI job checks shared-workflows out under `.workflows/`: a whole
 * repository, not the app. Matched and anchored the same way as the worktrees.
 */
export declare const workflowsBlock: (projectRoot: string) => RegExp;
/**
 * `expo export --platform web` renders the routes in a Node bundle first
 * (web.output: 'static'). Under the `node` + `import` conditions, `tslib`
 * resolves to `tslib/modules/index.js`, which default-imports the UMD
 * `tslib.js`; Metro's interop leaves that default `undefined`, so rxjs (via
 * @apollo/client) crashes with "Cannot destructure property '__extends'".
 * Pinning the web resolution to tslib's ESM build exports the helpers
 * directly. Native bundles resolve tslib normally and are untouched.
 */
export declare const webResolveRequest: (defaultResolveRequest?: AppResolveRequest | null) => ResolveRequest;
/**
 * @param config what `getDefaultConfig(__dirname)` from `expo/metro-config` returned
 * @returns the same configuration, changed
 */
export declare function withSharedMetroConfig<T extends MetroConfigLike>(config: T, { web }?: MetroPresetOptions): T;
export {};
