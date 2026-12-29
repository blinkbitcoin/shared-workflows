import { mkdir, rename } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkNeeds } from './web-app-needs.mjs';
import { isAssetRegistry, isReactNativesOwn, LIBRARIES, PAGE, pageFile, standInsFor, } from './web-app-stand-ins.mjs';
/*
 * The bundle of an app for a browser: the app's own Metro configuration turned to platform
 * "web", with the stand-ins of web-app-stand-ins.mts. Metro is the app's own.
 */
const PACKAGE = fileURLToPath(new URL('../../', import.meta.url));
const WORKER = path.join(PACKAGE, 'runtime/web-worker.cjs');
/** Where Metro's worker processes find the app's own transform worker: web-worker.cjs. */
export const WORKER_ENV = 'STORY_WEB_WORKER';
/** And which file stands in for which library, as JSON. */
export const LIBRARIES_ENV = 'STORY_WEB_LIBRARIES';
const ASSETS = 'react-native-web/asset-registry';
/** What this package's page code takes from its own dependencies; the rest is the app's. */
const OURS = /^(buffer|@noble\/hashes)\//;
export const webMetroConfig = (app, options) => {
    const { rootDir } = options;
    const standInFor = standInsFor(options);
    const appResolve = app.resolver?.resolveRequest;
    /** This package's page code uses the app's React and libraries, wherever it is installed. */
    const askedFrom = (name, from) => from.startsWith(PAGE) && !name.startsWith('.') && !OURS.test(name)
        ? path.join(rootDir, 'index.js')
        : from;
    return {
        ...app,
        projectRoot: rootDir,
        watchFolders: [...new Set([rootDir, PACKAGE, ...(app.watchFolders ?? [])])],
        transformerPath: WORKER,
        transformer: { ...app.transformer, assetRegistryPath: ASSETS },
        // React Native's polyfills and its start-up module are for its own engine.
        serializer: {
            ...app.serializer,
            getModulesRunBeforeMainModule: () => [],
            getPolyfills: () => [],
        },
        resolver: {
            ...app.resolver,
            useWatchman: false,
            platforms: ['web', 'android', 'ios'],
            resolverMainFields: ['browser', 'module', 'main'],
            unstable_conditionNames: [],
            unstable_conditionsByPlatform: { web: ['browser'] },
            resolveRequest: (context, name, platform) => {
                const { originModulePath: from } = context;
                const filePath = standInFor(name, from);
                if (filePath !== null)
                    return { type: 'sourceFile', filePath };
                // The app's own resolver comes next, with Metro's as the one it falls back on.
                const next = appResolve ?? context.resolveRequest;
                const asked = { ...context, originModulePath: askedFrom(name, from) };
                // There to be found, and its code put aside by the worker: only a phone's has them all.
                if (isReactNativesOwn(name))
                    return next(asked, name, 'android');
                // Metro puts `.native.js` above plain `.js` for every platform; a browser is not native.
                const web = { ...asked, preferNativePlatform: false };
                return next(web, isAssetRegistry(name) ? ASSETS : name, platform);
            },
        },
    };
};
/** The app's own Metro, found through React Native's configuration of it, as pnpm needs. */
const metroOf = (rootDir) => {
    const app = createRequire(path.join(rootDir, 'package.json'));
    const reactNative = createRequire(app.resolve('@react-native/metro-config'));
    const config = createRequire(reactNative.resolve('metro-config'));
    const metro = createRequire(config.resolve('metro'));
    return {
        tools: reactNative('metro-config'),
        metro: config('metro'),
        worker: metro.resolve('metro-transform-worker'),
    };
};
/** Builds the app into the file given. */
export const buildWebApp = async (app, options, bundle) => {
    const { rootDir } = options;
    checkNeeds(rootDir);
    const { tools, metro, worker } = metroOf(rootDir);
    process.env[WORKER_ENV] = worker;
    process.env[LIBRARIES_ENV] = JSON.stringify(Object.fromEntries(LIBRARIES));
    const own = webMetroConfig(app, options);
    const unfinished = `${bundle}.new.js`;
    await mkdir(path.dirname(bundle), { recursive: true });
    // A debug build, as the flows use on a phone: the app's developer screen is part of it.
    await metro.runBuild(tools.mergeConfig(await tools.getDefaultConfig(rootDir), own), {
        entry: pageFile('page/entry.tsx'),
        platform: 'web',
        dev: true,
        minify: false,
        out: unfinished,
        sourceMap: false,
    });
    // Put in place in one step: a server that is running never hands out half a bundle.
    await rename(unfinished, bundle);
};
