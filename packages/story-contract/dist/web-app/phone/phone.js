// The phone behind the stand-ins. What the app stores is in localStorage, as is what the phone
// itself keeps (what was copied, where it is), so it outlives a reload as it outlives a restart
// of the app; a new browser context is a phone out of its box.
//
// `globalThis.storyPhone` is what a story does to the phone itself (its Back key, a link
// opened from outside), as story-contract's run in a browser asks for it (docs/web.md there).
/** Part of localStorage, as a map. */
export const store = (area) => ({
    get: (key) => localStorage.getItem(`${area}:${key}`),
    set: (key, value) => localStorage.setItem(`${area}:${key}`, value),
    delete: (key) => localStorage.removeItem(`${area}:${key}`),
    keys: () => Object.keys(localStorage)
        .filter((key) => key.startsWith(`${area}:`))
        .map((key) => key.slice(area.length + 1)),
});
const own = store('phone');
/** An emulator's own, far from every place the stories know: a story near them says so. */
const OUT_OF_THE_BOX = { latitude: 37.4219983, longitude: -122.084 };
const holder = globalThis;
holder.webPhone ??= {
    opened: [],
    get clipboard() {
        return own.get('clipboard') ?? '';
    },
    set clipboard(text) {
        own.set('clipboard', text);
    },
    get location() {
        const place = own.get('location');
        return place === null ? OUT_OF_THE_BOX : JSON.parse(place);
    },
    set location(place) {
        own.set('location', JSON.stringify(place));
    },
    state: 'active',
};
export const phone = holder.webPhone;
/** What a story does to the phone; each stand-in adds what it answers for. */
holder.storyPhone ??= {};
export const storyPhone = holder.storyPhone;
storyPhone.setLocation = (value) => {
    phone.location = value;
};
/** What React and the bundler look for on any object, whether it is there or not. */
export const PROBED = new Set([
    ...['then', '$$typeof', 'default', 'toJSON', 'prototype', 'displayName', '__esModule'],
]);
/** A library's stand-in that fails by name on anything nobody wrote. */
export const strict = (library, members) => new Proxy(members, {
    get: (target, name, receiver) => {
        if (typeof name !== 'string' || name in target)
            return Reflect.get(target, name, receiver);
        if (PROBED.has(name))
            return undefined;
        throw new Error(`[web] ${library}.${name} has no stand-in in the web build`);
    },
});
/** Listeners of one event. */
export const listeners = () => {
    const all = new Set();
    return {
        add: (listener) => {
            all.add(listener);
            return { remove: () => void all.delete(listener) };
        },
        tell: (value) => {
            for (const listener of [...all])
                listener(value);
        },
    };
};
