import { existsSync, realpathSync } from 'node:fs';
import type { Server } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fail } from '../domain/errors.mts';
import type { PageSettings } from '../domain/web-app.mts';
import { type AppMetroConfig, buildWebApp } from './web-app-build.mts';
import { fontFiles, pageHtml } from './web-app-html.mts';
import { fontFile, webServer } from './web-app-server.mts';
import type { StandInOptions } from './web-app-stand-ins.mts';

/*
 * An app's web build, for `story-contract run --web`: the app unchanged, drawn by
 * react-native-web on a page the size of a phone's screen (docs/web-app.md). The app gives its
 * settings, and its own stand-ins for what this package does not know; `build` makes the
 * bundle and `serve` hands it out with the backend behind it, on one address.
 */

export type WebAppOptions = {
  /** The app's root directory. Every other path starts there. */
  readonly rootDir: string;
  /** The name the app registers its root component under (`AppRegistry.registerComponent`). */
  readonly name: string;
  /** The app's own Metro configuration. */
  readonly metro: AppMetroConfig;
  /** The app's index module; `index.js` by default. */
  readonly index?: string;
  /**
   * A module of the app's that runs in the page before its index: it adds native modules and
   * played servers (`story-contract/web-app/phone`). What its default export returns is waited for.
   */
  readonly setup?: string;
  /** The app's stand-ins for libraries this package has none for, or another than its own. */
  readonly standIns?: Readonly<Record<string, string>>;
  /** Libraries that are told they run on Android, as the app is: its UI kit. */
  readonly toldAndroid?: readonly string[];
  readonly fonts?: {
    readonly folders: readonly string[];
    readonly families: Readonly<Record<string, string>>;
    readonly text: readonly string[];
  };
  /** Files the app asks for by an address of its own, such as a WebAssembly module. */
  readonly files?: Readonly<Record<string, string>>;
  /** What the page is told about the app: ../domain/web-app.mts. */
  readonly page?: Partial<Omit<PageSettings, 'name' | 'reactNative'>>;
  /** Fields the app asks for that the backend under test does not have. */
  readonly absent?: readonly string[];
  /**
   * An answer to a GraphQL request the backend under test has no data for, or a promise of it;
   * null or undefined for none.
   */
  readonly answer?: (body: string) => unknown;
  /** Where the bundle goes; `node_modules/.cache/story-contract/web/app.js` by default. */
  readonly bundle?: string;
};

export type WebAppPorts = {
  /** The page's own port. */
  readonly port: number;
  /** The port of the story proxy, or of the backend itself. */
  readonly backend: number;
};

export type WebApp = {
  readonly bundle: string;
  /** Font files the page asks for that are in none of the folders: text will look different. */
  readonly missingFonts: readonly string[];
  readonly build: () => Promise<void>;
  /** The server, once it listens. */
  readonly serve: (ports: WebAppPorts) => Promise<Server>;
};

const BUNDLE = 'node_modules/.cache/story-contract/web/app.js';
/** The kinds of file Metro takes for assets, for an app whose configuration names none. */
const ASSET_TYPES = (
  'bmp gif jpg jpeg png psd svg webp xml m4v mov mp4 mpeg mpg webm ' +
  'aac aiff caf m4a mp3 wav html pdf yaml yml otf ttf zip'
).split(' ');
const NO_FONTS = { folders: [], families: {}, text: [] };
const PAGE = { version: '1.0.0', build: '1', hosts: {}, env: {}, remoteConfig: {} };

type Paths = Readonly<Record<string, string>>;

/** The root directory as Metro names the files in it: whole, with no link in it nor slash behind. */
const rootOf = (written: string): string => {
  const whole = path.resolve(written);
  return existsSync(whole)
    ? realpathSync(whole)
    : fail('config', `rootDir is no directory: ${whole}`);
};

const settingsAt = (port: number, { rootDir, name, page }: WebAppOptions): PageSettings => {
  const app = createRequire(path.join(rootDir, 'package.json'));
  const { version } = app('react-native/package.json') as { version: string };
  return { ...PAGE, metroPort: port, ...page, name, reactNative: version };
};

export const webApp = (given: WebAppOptions): WebApp => {
  const options = { ...given, rootDir: rootOf(given.rootDir) };
  const { rootDir, fonts = NO_FONTS } = options;
  const at = (file: string) => path.resolve(rootDir, file);
  const allAt = (files: Paths = {}): Paths =>
    Object.fromEntries(Object.entries(files).map(([name, file]) => [name, at(file)]));
  const standIns: StandInOptions = {
    rootDir,
    index: at(options.index ?? 'index.js'),
    ...(options.setup === undefined ? {} : { setup: at(options.setup) }),
    standIns: allAt(options.standIns),
    toldAndroid: options.toldAndroid ?? [],
  };
  const bundle = at(options.bundle ?? BUNDLE);
  const fontFolders = fonts.folders.map(at);

  return {
    bundle,
    missingFonts: fontFiles(fonts).filter((name) => fontFile(fontFolders, name) === null),
    build: () => buildWebApp(options.metro, standIns, bundle),
    serve: async ({ port, backend }) => {
      if (!existsSync(bundle)) fail('config', `there is no web build at ${bundle}: build it first`);
      const server = webServer({
        rootDir,
        html: pageHtml(settingsAt(port, options), fonts),
        bundle,
        fontFolders,
        files: allAt(options.files),
        backend,
        assetTypes: options.metro.resolver?.assetExts ?? ASSET_TYPES,
        absent: options.absent ?? [],
        answer: options.answer ?? (() => null),
      });
      return new Promise((done, failed) => {
        server.once('error', failed);
        server.listen(port, '127.0.0.1', () => done(server));
      });
    },
  };
};

type Environment = Readonly<Record<string, string | undefined>>;

const portFrom = (env: Environment, name: string): number => {
  const written = env[name] ?? '';
  const port = /^\d+$/.test(written) ? Number(written) : 0;
  return port > 0 && port < 65536 ? port : fail('config', `serve needs a port in ${name}`);
};

/**
 * The program an app runs its web build with: `build`, or `serve` on WEB_PREVIEW_PORT with the
 * story proxy on STORY_PROXY_PORT behind it. Gives the server it started, if any.
 */
export const runWebApp = async (
  app: WebApp,
  [command]: readonly string[],
  { env, say }: { readonly env: Environment; readonly say: (line: string) => void },
): Promise<Server | null> => {
  if (command === 'build') {
    const started = Date.now();
    await app.build();
    say(`web build: ${app.bundle} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
    return null;
  }
  if (command !== 'serve')
    return fail('config', 'say what to do with the web build: build or serve');
  const port = portFrom(env, 'WEB_PREVIEW_PORT');
  const backend = portFrom(env, 'STORY_PROXY_PORT');
  for (const name of app.missingFonts)
    say(`${name} is missing: text in that font will look different`);
  const server = await app.serve({ port, backend });
  say(`web build on http://localhost:${port}, story proxy ${backend}`);
  return server;
};
