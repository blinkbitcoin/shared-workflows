/**
 * Claude Code puts git worktrees under `.claude/worktrees/<name>/`: whole
 * checkouts of the repository, each with its own node_modules. Jest's crawl
 * does not read `.gitignore`, so without this it runs every worktree's suites
 * as well, against a second copy of React ("Invalid hook call"). Anchored to
 * `<rootDir>` because a worktree's own root is itself under `.claude/worktrees/`
 * - an unanchored `/\.claude/worktrees/` would ignore every test there.
 * `modulePathIgnorePatterns` keeps their package.json files and `__mocks__`
 * out of the module map, which otherwise reports them as naming collisions.
 */
export declare const WORKTREES = "<rootDir>/\\.claude/worktrees/";
/**
 * Every CI job checks shared-workflows out under `.workflows/`: a whole
 * repository with its own package.json files and tests, none of it the app's
 * code. Anchored to `<rootDir>` like the worktrees, so a checkout that itself
 * sits under a `.workflows/` directory still runs its own tests.
 */
export declare const WORKFLOWS = "<rootDir>/\\.workflows/";
/** The directories no project walks into: module map, tests or coverage. */
export declare const IGNORED_DIRECTORIES: string[];
/** The file every project's `setupFilesAfterEnv` ends with: the silent-tests guard. */
export declare const CONSOLE_SETUP: string;
/**
 * Stand-ins for native Expo modules, wired in through `moduleNameMapper`. A
 * module an app does not install is never imported, so mapping it costs
 * nothing.
 */
export declare const EXPO_MOCKS: {
    '^expo-secure-store$': string;
    '^expo-sqlite/kv-store$': string;
    '^expo-updates$': string;
};
/**
 * Every entry is a claim that the file has no behaviour a test could assert,
 * so the generic list is short; an app appends its own generated and
 * zero-statement paths. Unlike the other coverage options this one is scoped
 * to a project, not to the root configuration, so both projects carry it - a
 * root-level copy is silently ignored when `projects` is set.
 */
export declare const COVERAGE_PATH_IGNORE_PATTERNS: string[];
/**
 * Packages that ship untranspiled code and so must go through the transform.
 * The (?!\.pnpm/) guard in the pattern skips pnpm's nested
 * `.pnpm/<pkg>/node_modules/` hop, so the list matches against the real inner
 * package name, not the pnpm store directory.
 */
export declare const TRANSFORM_PACKAGES: string[];
/**
 * Paths the app project never collects tests from.
 *
 * `/plugins/` because the app project has no explicit `testMatch`: without
 * it, jest-expo would pick the plugin suites up as well and every plugin test
 * would run twice. `/.workflows/` because CI checks shared-workflows out into
 * the workspace, and it ships its own `*.test.mjs`; jest-expo would pick those
 * up and fail on `import.meta`. `<rootDir>/rules/` holds Semgrep's own
 * `<rule-id>.test.tsx` fixtures (deliberately uninstantiable snippets, never a
 * Jest suite), anchored to the root so an app's own `src/rules/` is still
 * tested.
 */
export declare const TEST_PATH_IGNORE_PATTERNS: string[];
/** What the coverage gate measures: the app, the local modules' wrappers, the config plugins. */
export declare const COLLECT_COVERAGE_FROM: string[];
/**
 * The Babel plugin that gives a dependency its own file as `import.meta.url`
 * (see the file). Without it msw 3's interceptors throw "Invalid URL:
 * ./llhttp/llhttp.wasm" as `msw/node` loads.
 */
export declare const IMPORT_META_URL_PLUGIN: string;
/** jest-expo's `transform` key for scripts, the entry the plugin is added to. */
export declare const SCRIPT_TRANSFORM = "\\.[jt]sx?$";
/**
 * jest-expo's script transform with `IMPORT_META_URL_PLUGIN` added to its Babel
 * options, as a `transform` map of one entry; empty when jest-expo is not
 * installed or has no such entry, which leaves its own in place. jest-expo's
 * options (its Babel configuration file, roots and caller) are kept exactly:
 * they are read from its preset as installed in `appRoot`, which resolves
 * them from the working directory.
 */
export declare function scriptTransform(appRoot: any): {
    "\\.[jt]sx?$"?: undefined;
} | {
    "\\.[jt]sx?$": any[];
};
/** The `moduleNameMapper` pattern for the module msw imports to intercept `fetch`. */
export declare const MSW_FETCH_INTERCEPTOR = "^@mswjs/interceptors/fetch$";
/**
 * Under msw 3, maps its `fetch` interceptor to the browser build, as a
 * `moduleNameMapper` of one entry; empty under msw 2 and when msw is not
 * installed.
 *
 * msw 3's Node interceptor (`@mswjs/interceptors` 0.45) no longer replaces
 * `globalThis.fetch`: it calls the real one and intercepts at the socket. Under
 * jest-expo the global `fetch` is Expo's, which opens no Node socket, so no
 * request reaches msw and Expo's `fetch` fails ("Unsupported BodyInit type").
 * The browser build replaces `globalThis.fetch` the way msw 2's interceptor
 * did. msw 2's (0.41) lays the files out differently
 * (`lib/node/interceptors/fetch/index.cjs`) and needs nothing, so the mapping
 * is added only for msw 3's layout. The interceptors package does not export
 * its package.json, so the path comes from resolving the export msw imports,
 * from msw's own directory.
 */
export declare function mswFetchMapper(appRoot: any): {
    "^@mswjs/interceptors/fetch$"?: undefined;
} | {
    "^@mswjs/interceptors/fetch$": string;
};
/**
 * The app project's `fakeTimers`: fake timers leave `queueMicrotask` real.
 * msw 3 finishes each request by emitting its response event from a
 * `queueMicrotask` callback, which Jest fakes by default: with fake timers on,
 * `response:mocked` never fires and every request after the first waits for
 * ever, so a screen test stays on its loading state. expo-router's
 * `renderRouter` turns fake timers on itself, and Jest applies this to a bare
 * `jest.useFakeTimers()` too. This holds for every app, with or without msw: a
 * test can no longer step a `queueMicrotask` callback with Jest's timer
 * functions; it runs as the current task ends, as it does outside a test.
 */
export declare const FAKE_TIMERS: {
    doNotFake: string[];
};
/**
 * The regular expression for `transformIgnorePatterns`: ignore node_modules,
 * except the packages that have to be transformed.
 */
export declare const transformIgnorePattern: (packages: any) => string;
/**
 * The effective Jest configuration.
 *
 * @param {object} [options]
 * @param {string[]} [options.setupFiles] the app project's `setupFiles` (environment variables)
 * @param {string[]} [options.setupFilesAfterEnv] the app project's own setup files; the console guard is appended
 * @param {Record<string, string>} [options.moduleNameMapper] the app's aliases, matched after msw 3's `fetch` mapping (the same key replaces it) and before the Expo stand-ins
 * @param {string[]} [options.coveragePathIgnorePatterns] appended to the generic list, in both projects
 * @param {string[]} [options.testPathIgnorePatterns] appended to the app project's generic list
 * @param {string[]} [options.transformPackages] more packages the app project has to transform
 * @param {string[]} [options.collectCoverageFrom] replaces the generic list
 * @param {boolean} [options.consoleGuard] false leaves the silent-tests guard out (an adopting repository with noisy suites)
 * @param {string} [options.appRoot] where jest-expo and msw are read from; the working directory, where Jest and jest-expo run, by default
 */
export declare function createJestConfig({ setupFiles, setupFilesAfterEnv, moduleNameMapper, coveragePathIgnorePatterns, testPathIgnorePatterns, transformPackages, collectCoverageFrom, consoleGuard, appRoot, }?: {
    appRoot?: string | undefined;
    collectCoverageFrom?: string[] | undefined;
    consoleGuard?: boolean | undefined;
    coveragePathIgnorePatterns?: never[] | undefined;
    moduleNameMapper?: {} | undefined;
    setupFiles?: never[] | undefined;
    setupFilesAfterEnv?: never[] | undefined;
    testPathIgnorePatterns?: never[] | undefined;
    transformPackages?: never[] | undefined;
}): {
    projects: ({
        displayName: string;
        preset: string;
        testTimeout: number;
        setupFiles: never[];
        setupFilesAfterEnv: string[];
        moduleNameMapper: {
            '^expo-secure-store$': string;
            '^expo-sqlite/kv-store$': string;
            '^expo-updates$': string;
            "^@mswjs/interceptors/fetch$"?: undefined;
        } | {
            '^expo-secure-store$': string;
            '^expo-sqlite/kv-store$': string;
            '^expo-updates$': string;
            "^@mswjs/interceptors/fetch$": string;
        };
        fakeTimers: {
            doNotFake: string[];
        };
        transform: {
            "\\.[jt]sx?$"?: undefined;
            '\\.mjs$': string;
            '^.+\\.tsx?$'?: undefined;
        } | {
            "\\.[jt]sx?$": any[];
            '\\.mjs$': string;
            '^.+\\.tsx?$'?: undefined;
        };
        transformIgnorePatterns: string[];
        testPathIgnorePatterns: string[];
        modulePathIgnorePatterns: string[];
        coveragePathIgnorePatterns: string[];
        testEnvironment?: undefined;
        testMatch?: undefined;
    } | {
        preset?: undefined;
        setupFiles?: undefined;
        moduleNameMapper?: undefined;
        fakeTimers?: undefined;
        transformIgnorePatterns?: undefined;
        testPathIgnorePatterns?: undefined;
        displayName: string;
        testEnvironment: string;
        testTimeout: number;
        setupFilesAfterEnv: string[];
        testMatch: string[];
        modulePathIgnorePatterns: string[];
        transform: {
            '^.+\\.tsx?$': (string | {
                presets: string[];
            })[];
        };
        coveragePathIgnorePatterns: string[];
    })[];
    collectCoverageFrom: string[];
    coverageReporters: string[];
    coverageThreshold: {
        global: {
            lines: number;
            branches: number;
            functions: number;
            statements: number;
        };
    };
};
