// What TypeScript 7 refuses in an app's tsconfig.json, for sync-tooling and the
// doctor. The shared check:types runs TypeScript 7 (the @typescript/native pin),
// which removed `baseUrl` and resolves every `paths` target from the
// configuration's own directory, so a target must start with ./ or ../ (or be
// absolute). TypeScript 6 accepts both forms, so the fix is safe before the
// move. A program cannot rewrite them for the app: each is a step for a human,
// one line each.
//
// Only the app's own tsconfig.json is read, never a file it extends: the
// shared presets set neither option, and a package's own base is not the app's
// to edit.
import path from 'node:path';
import { stripComments } from '../bin/check-ignored-directories.mjs';
export const TSCONFIG = 'tsconfig.json';
/** JSON with comments and trailing commas, as TypeScript reads a tsconfig, parsed. */
export function parseTsconfig(text) {
    const withoutCommas = stripComments(text).replace(/("(?:\\.|[^"\\])*")|,(\s*[}\]])/g, (_match, string, closing) => string ?? closing);
    return JSON.parse(withoutCommas);
}
/** Whether a `paths` target resolves from the configuration's directory. */
const relative = (target) => target.startsWith('./') || target.startsWith('../') || target.startsWith('/');
/** Each step TypeScript 7 needs in the tsconfig.json at `root`, one line each; none when there is no file. */
export function tsconfigManual(root, io) {
    const text = io.read(path.join(root, TSCONFIG));
    if (text === null)
        return [];
    let options;
    try {
        options = parseTsconfig(text).compilerOptions ?? {};
    }
    catch (e) {
        return [`${TSCONFIG} is not JSON with comments (${e.message}): fix it so TypeScript can read it`];
    }
    const manual = [];
    if (options.baseUrl !== undefined) {
        manual.push(`${TSCONFIG} sets baseUrl, which TypeScript 7 removed: delete it and start each paths target with ./ (resolved from ${TSCONFIG}'s directory)`);
    }
    for (const [pattern, targets] of Object.entries(options.paths ?? {})) {
        for (const target of [targets].flat().filter((entry) => !relative(entry))) {
            manual.push(`${TSCONFIG}'s paths entry "${pattern}" points at "${target}", which TypeScript 7 refuses: write it "./${target}"`);
        }
    }
    return manual;
}
