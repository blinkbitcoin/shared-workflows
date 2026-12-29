// Metro's own transform worker, except that it leaves `Platform.OS` in the code. Metro writes
// the platform it builds for in its place, which here would tell the app it runs on "web";
// who is told what is decided by the `Platform` each file is given
// (src/runtime/web-app-stand-ins.mts). Metro's workers are processes of their own, so where
// the app has Metro's comes in the environment, from src/runtime/web-app-build.mts.
'use strict';

const worker = require(process.env.STORY_WEB_WORKER);

module.exports = {
  ...worker,
  /** As Metro calls it: the configuration, the root, the file, its text, the options, and more. */
  transform: (...args) => {
    const [config, root, file, data, options, ...more] = args;
    const own = { ...options, inlinePlatform: false };
    return worker.transform(config, root, file, data, own, ...more);
  },
};
