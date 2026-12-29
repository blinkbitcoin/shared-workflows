import { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fail } from '../domain/errors.mjs';
import { buildWebApp } from './web-app-build.mjs';
import { fontFiles, pageHtml } from './web-app-html.mjs';
import { fontFile, webServer } from './web-app-server.mjs';
const BUNDLE = 'node_modules/.cache/story-contract/web/app.js';
/** The kinds of file Metro takes for assets, for an app whose configuration names none. */
const ASSET_TYPES = ('bmp gif jpg jpeg png psd svg webp xml m4v mov mp4 mpeg mpg webm ' +
    'aac aiff caf m4a mp3 wav html pdf yaml yml otf ttf zip').split(' ');
const NO_FONTS = { folders: [], families: {}, text: [] };
const PAGE = { version: '1.0.0', build: '1', hosts: {}, env: {}, remoteConfig: {} };
/** The root directory as Metro names the files in it: whole, with no link in it nor slash behind. */
const rootOf = (written) => {
    const whole = path.resolve(written);
    return existsSync(whole)
        ? realpathSync(whole)
        : fail('config', `rootDir is no directory: ${whole}`);
};
const settingsAt = (port, { rootDir, name, page }) => {
    const app = createRequire(path.join(rootDir, 'package.json'));
    const { version } = app('react-native/package.json');
    return { ...PAGE, metroPort: port, ...page, name, reactNative: version };
};
export const webApp = (given) => {
    const options = { ...given, rootDir: rootOf(given.rootDir) };
    const { rootDir, fonts = NO_FONTS } = options;
    const at = (file) => path.resolve(rootDir, file);
    const allAt = (files = {}) => Object.fromEntries(Object.entries(files).map(([name, file]) => [name, at(file)]));
    const standIns = {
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
            if (!existsSync(bundle))
                fail('config', `there is no web build at ${bundle}: build it first`);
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
const portFrom = (env, name) => {
    const written = env[name] ?? '';
    const port = /^\d+$/.test(written) ? Number(written) : 0;
    return port > 0 && port < 65536 ? port : fail('config', `serve needs a port in ${name}`);
};
/**
 * The program an app runs its web build with: `build`, or `serve` on WEB_PREVIEW_PORT with the
 * story proxy on STORY_PROXY_PORT behind it. Gives the server it started, if any.
 */
export const runWebApp = async (app, [command], { env, say }) => {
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
