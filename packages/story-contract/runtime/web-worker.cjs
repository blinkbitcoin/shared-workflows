// Metro's own transform worker, with three changes to what goes into it:
//
// - `Platform.OS` stays in the code. Metro writes the platform it builds for in its place, which
//   here would tell the app it runs on "web"; who is told what is decided by the `Platform` each
//   file is given (src/runtime/web-app-stand-ins.mts).
// - A stand-in for a library fails by name on what it does not have (src/web-app/page/strict.ts).
// - A file of React Native's own, asked for by its path, is for a phone's engine: in its place is
//   a module that fails by that name once something is read from it.
//
// Metro's workers are processes of their own, so where the app has Metro's, and which file
// stands in for which library, come in the environment, from src/runtime/web-app-build.mts.
'use strict';

const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const worker = require(process.env.STORY_WEB_WORKER);
const LIBRARIES = process.env.STORY_WEB_LIBRARIES;
const libraries = new Map(Object.entries(JSON.parse(LIBRARIES)));

const REACT_NATIVE =
  /(?:^|[/\\])node_modules[/\\](react-native[/\\](?!node_modules[/\\]).+?)(?:\.(?:android|native))?\.[jt]sx?$/;

const strict = (call) => `module.exports = require('story-contract:strict').${call};`;

/** What is bundled for a file: its own code, or the code that takes its place. */
const codeOf = (root, file, data) => {
  const own = REACT_NATIVE.exec(file)?.[1];
  if (own !== undefined)
    return Buffer.from(strict(`unknownModule(${JSON.stringify(own.replaceAll('\\', '/'))})`));
  const library = libraries.get(path.resolve(root, file));
  if (library === undefined) return data;
  const wrapped = strict(`strictLibrary(${JSON.stringify(library)}, module.exports)`);
  return Buffer.from(`${data}\n${wrapped}\n`);
};

/** What this worker does to a file is part of what Metro keeps the result under. */
const OWN = createHash('sha1').update(readFileSync(__filename)).update(LIBRARIES).digest('hex');

module.exports = {
  ...worker,
  getCacheKey: (...args) => `${worker.getCacheKey(...args)}-${OWN}`,
  /** As Metro calls it: the configuration, the root, the file, its text, the options, and more. */
  transform: (...args) => {
    const [config, root, file, data, options, ...more] = args;
    const own = { ...options, inlinePlatform: false };
    return worker.transform(config, root, file, codeOf(root, file, data), own, ...more);
  },
};
