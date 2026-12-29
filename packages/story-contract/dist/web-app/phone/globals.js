// The globals of Node that the app's libraries count on (node-libs-react-native/globals).
import { Buffer } from 'buffer/index.js';
const known = globalThis;
Object.assign(globalThis, {
    global: globalThis,
    Buffer,
    process: {
        ...known.process,
        env: { NODE_ENV: 'development', ...known.process?.env },
        nextTick: (run, ...args) => queueMicrotask(() => run(...args)),
        browser: true,
        version: '',
        versions: {},
    },
    setImmediate: known.setImmediate ?? ((run, ...args) => setTimeout(run, 0, ...args)),
    clearImmediate: clearTimeout,
});
