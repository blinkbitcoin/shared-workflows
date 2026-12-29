import { mkdir, rename } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkNeeds } from './web-app-needs.mts';
import {
  isAssetRegistry,
  isReactNativesOwn,
  LIBRARIES,
  PAGE,
  pageFile,
  type StandInOptions,
  standInsFor,
} from './web-app-stand-ins.mts';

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

type Resolution = { readonly type: string; readonly filePath?: string };
type Resolve = (context: Context, name: string, platform: string | null) => Resolution;
type Context = {
  readonly originModulePath: string;
  readonly preferNativePlatform?: boolean;
  readonly resolveRequest: Resolve;
};
type Section = Readonly<Record<string, unknown>>;
/** The parts of a Metro configuration this touches. */
export type AppMetroConfig = {
  readonly watchFolders?: readonly string[];
  readonly transformer?: Section;
  readonly serializer?: Section;
  readonly resolver?: Section & {
    readonly assetExts?: readonly string[];
    /** Metro's own type for it is wider than what is used of it here. */
    readonly resolveRequest?: unknown;
  };
};

export const webMetroConfig = (app: AppMetroConfig, options: StandInOptions) => {
  const { rootDir } = options;
  const standInFor = standInsFor(options);
  const appResolve = app.resolver?.resolveRequest as Resolve | null | undefined;
  /** This package's page code uses the app's React and libraries, wherever it is installed. */
  const askedFrom = (name: string, from: string): string =>
    from.startsWith(PAGE) && !name.startsWith('.') && !OURS.test(name)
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
      resolveRequest: (context: Context, name: string, platform: string | null): Resolution => {
        const { originModulePath: from } = context;
        const filePath = standInFor(name, from);
        if (filePath !== null) return { type: 'sourceFile', filePath };
        // The app's own resolver comes next, with Metro's as the one it falls back on.
        const next = appResolve ?? context.resolveRequest;
        const asked = { ...context, originModulePath: askedFrom(name, from) };
        // There to be found, and its code put aside by the worker: only a phone's has them all.
        if (isReactNativesOwn(name)) return next(asked, name, 'android');
        // Metro puts `.native.js` above plain `.js` for every platform; a browser is not native.
        const web = { ...asked, preferNativePlatform: false };
        return next(web, isAssetRegistry(name) ? ASSETS : name, platform);
      },
    },
  };
};

type MetroConfigTools = {
  getDefaultConfig: (rootDir: string) => Promise<object>;
  mergeConfig: (base: object, own: object) => object;
};
type MetroTools = { runBuild: (config: object, options: object) => Promise<unknown> };

/** The app's own Metro, found through React Native's configuration of it, as pnpm needs. */
const metroOf = (rootDir: string) => {
  const app = createRequire(path.join(rootDir, 'package.json'));
  const reactNative = createRequire(app.resolve('@react-native/metro-config'));
  const config = createRequire(reactNative.resolve('metro-config'));
  const metro = createRequire(config.resolve('metro'));
  return {
    tools: reactNative('metro-config') as MetroConfigTools,
    metro: config('metro') as MetroTools,
    worker: metro.resolve('metro-transform-worker'),
  };
};

/** Builds the app into the file given. */
export const buildWebApp = async (
  app: AppMetroConfig,
  options: StandInOptions,
  bundle: string,
): Promise<void> => {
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
