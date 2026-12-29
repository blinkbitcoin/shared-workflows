var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx, extraExtensions, ignoreCase) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        if (extraExtensions) {
            for (var extension in extraExtensions) {
                var suffix = path.slice(-extension.length);
                if (suffix === extension || ignoreCase && suffix.toLowerCase() === extension.toLowerCase()) {
                    var output = extraExtensions[extension];
                    return output === extension ? path : path.slice(0, -extension.length) + output;
                }
            }
        }
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { nodeFileSystem } from '../adapters/node-file-system.mjs';
import { nodeProcessRunner } from '../adapters/node-process-runner.mjs';
import { streamLogger } from '../adapters/stream-logger.mjs';
import { playwrightShop } from '../adapters/web/playwright-shop.mjs';
const STOP_SIGNALS = ['SIGINT', 'SIGTERM'];
const untilStopped = () => new Promise((resolve) => {
    const stop = () => {
        for (const signal of STOP_SIGNALS)
            process.off(signal, stop);
        resolve();
    };
    for (const signal of STOP_SIGNALS)
        process.once(signal, stop);
});
let loads = 0;
export const nodeRuntime = () => ({
    fs: nodeFileSystem(),
    runner: nodeProcessRunner(),
    logger: streamLogger(process.stdout, process.stderr),
    cwd: process.cwd(),
    env: process.env,
    home: homedir(),
    loadModule: (file) => import(__rewriteRelativeImportExtension(pathToFileURL(file).href)),
    loadFresh: (file) => import(__rewriteRelativeImportExtension(`${pathToFileURL(file).href}?fresh=${++loads}`)),
    untilStopped,
    now: () => new Date().toISOString(),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    openBrowser: (config) => playwrightShop(config),
    fetch: globalThis.fetch,
});
