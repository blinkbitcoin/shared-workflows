/**
 * Claude Code's git worktrees under `.claude/worktrees/` are whole checkouts
 * of the repository, node_modules included, and Metro crawls everything under
 * the project root. Matched both project-relative (Expo's crawler prunes the
 * directory, like its own `ios/Pods` entry) and absolute, anchored to the
 * project root: a worktree's own root is itself under `.claude/worktrees/`,
 * so an unanchored pattern would block the whole app there.
 */
export declare const worktreeBlock: (projectRoot: any) => RegExp;
/**
 * Every CI job checks shared-workflows out under `.workflows/`: a whole
 * repository, not the app. Matched and anchored the same way as the worktrees.
 */
export declare const workflowsBlock: (projectRoot: any) => RegExp;
/**
 * `expo export --platform web` renders the routes in a Node bundle first
 * (web.output: 'static'). Under the `node` + `import` conditions, `tslib`
 * resolves to `tslib/modules/index.js`, which default-imports the UMD
 * `tslib.js`; Metro's interop leaves that default `undefined`, so rxjs (via
 * @apollo/client) crashes with "Cannot destructure property '__extends'".
 * Pinning the web resolution to tslib's ESM build exports the helpers
 * directly. Native bundles resolve tslib normally and are untouched.
 */
export declare const webResolveRequest: (defaultResolveRequest: any) => (context: any, moduleName: any, platform: any) => any;
/**
 * @param {object} config what `getDefaultConfig(__dirname)` from `expo/metro-config` returned
 * @param {object} [options]
 * @param {boolean} [options.web] false for an app with no web target: leaves the web fixes out
 * @returns the same configuration, changed
 */
export declare function withSharedMetroConfig(config: any, { web }?: {
    web?: boolean | undefined;
}): any;
