import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
/**
 * Where an emulator reports itself until it is told otherwise: the Android emulator at
 * Google's campus in Mountain View, the iPhone simulator at the San Francisco coordinates its
 * custom location starts with (one whose location is set to None reports nothing: not
 * simulated). With a position to read, the app's "near me" works before a story moves the phone.
 */
const OUT_OF_THE_BOX = {
    android: { latitude: 37.4219983, longitude: -122.084 },
    ios: { latitude: 37.785834, longitude: -122.406417 },
};
const freshRunning = () => ({
    timers: new Set(),
    due: new Map(),
    requests: new Set(),
    sockets: new Set(),
    connections: new Set(),
    answers: new Set(),
    appState: 'active',
    dialogs: [],
    outside: null,
    linkListeners: new Set(),
    appStateListeners: new Set(),
    windowListeners: { blur: new Set(), focus: new Set() },
    watches: new Map(),
    ended: false,
    keyboard: { field: null, moves: 0 },
    moving: new Set(),
});
const freshPhone = () => ({
    platform: 'ios',
    build: 'debug',
    attested: false,
    storage: new Map(),
    databases: new Map(),
    keychain: new Map(),
    passwordManager: { present: false, saved: [] },
    secureKeys: new Map(),
    clipboard: '',
    online: true,
    faults: { names: [], rules: [] },
    throughProxy: false,
    permissions: new Map(),
    biometrics: { sensor: 'finger', enrolled: false, atPrompts: [] },
    camera: { sees: () => null },
    photo: null,
    nfc: { present: false, card: null },
    location: null,
    launchLink: null,
    opened: [],
    otherApps: new Set(),
    ownSchemes: new Set(),
    refused: [],
    failed: [],
    uncaught: [],
    reported: [],
    unreachable: new Set(),
    absent: [],
    reachable: [],
    standIns: {},
    servers: {},
    disk: null,
    remoteConfig: { console: {}, activated: new Map(), fetchedAt: null },
    running: freshRunning(),
});
export const phone = () => {
    const holder = globalThis;
    holder.__virtualPhone ??= freshPhone();
    return holder.__virtualPhone;
};
/** Where the phone is: where a story put it, or else where an emulator starts out. */
export const whereabouts = () => phone().location ?? OUT_OF_THE_BOX[phone().platform];
/** The phone is somewhere else, and whoever watches where it is, is told. */
export const moveTo = (location) => {
    phone().location = location;
    for (const told of [...phone().running.watches.values()])
        told();
};
/**
 * Whether the app may use what these permissions are for: one of them is granted, or the
 * person was asked for none of them (phone().permissions).
 */
export const permitted = (...names) => {
    const answers = names.flatMap((name) => phone().permissions.get(name) ?? []);
    return answers.length === 0 || answers.some((each) => each === 'granted' || each === 'limited');
};
/** A phone out of the box: nothing installed, nothing running, nothing stored. */
export const factoryReset = () => {
    killApp();
    const { disk } = phone();
    if (disk)
        rmSync(disk, { recursive: true, force: true });
    globalThis.__virtualPhone = freshPhone();
};
/** The folders a phone gives an app to keep files in: there from the start, and empty. */
export const APP_FOLDERS = {
    documents: '/data/documents',
    caches: '/data/caches',
    temporary: '/data/temp',
};
/** Where a path the app names is kept on the computer: inside this phone's own folder. */
export const diskPath = (appPath) => {
    const state = phone();
    if (state.disk === null) {
        state.disk = mkdtempSync(join(tmpdir(), 'virtual-phone-'));
        for (const folder of Object.values(APP_FOLDERS))
            mkdirSync(join(state.disk, folder), { recursive: true });
    }
    return join(state.disk, appPath);
};
/** The app's process is gone: its listeners with it, its storage not. */
export const killApp = () => {
    const dead = phone().running;
    phone().running = freshRunning();
    // Set by installTimers (system.ts), which setup.ts runs before any app starts.
    const { __phoneTimers: real } = globalThis;
    for (const handle of dead.timers)
        real.clear(handle);
    for (const request of dead.requests)
        request.abort();
    for (const open of [...dead.sockets, ...dead.connections, ...dead.answers])
        open.close();
};
/**
 * The app's process is gone, and then what React still holds of it here is cleared away. A
 * phone does no such clearing: what the app does as its parts are taken down (saves, sends,
 * opens a page) is done by nobody there, so here it comes to nothing.
 */
export const endApp = async (clearAway) => {
    killApp();
    phone().running.ended = true;
    try {
        await clearAway();
    }
    finally {
        killApp();
    }
};
/** The phone loses its connection, and with it what was connected, or gets it back. */
export const setOnline = (online) => {
    phone().online = online;
    if (!online)
        for (const socket of phone().running.sockets)
            socket.close();
};
/**
 * Whether the process that loaded a fake is still the one running. A killed process never
 * gets an answer: `new Promise(() => {})` is what its pending calls amount to.
 */
export const processOf = () => {
    const born = phone().running;
    return { alive: () => phone().running === born };
};
export const never = () => new Promise(() => { });
/**
 * A native library's methods as the process that loaded it sees them: once that process is
 * killed, what is left of it in memory calls nothing and changes nothing.
 */
export const whileAlive = (members) => {
    const process = processOf();
    const held = Object.entries(members).map(([name, member]) => [
        name,
        typeof member === 'function'
            ? (...args) => (process.alive() ? member(...args) : never())
            : member,
    ]);
    return Object.fromEntries(held);
};
/**
 * A fake that fails loudly on anything it does not simulate. A member nobody wrote must
 * never answer: a silent `undefined` is how a simulation drifts from the phone unnoticed.
 */
export const strict = (library, members) => new Proxy(members, {
    get: (target, name, receiver) => {
        if (typeof name !== 'string' || name in target)
            return Reflect.get(target, name, receiver);
        // Asked of anything that is awaited or drawn. No library has them.
        if (name === 'then' || name === '$$typeof')
            return undefined;
        throw new Error(`virtual phone: ${library}.${name} is not simulated`);
    },
});
