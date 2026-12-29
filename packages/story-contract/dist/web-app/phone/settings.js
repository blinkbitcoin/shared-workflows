const NONE = {
    name: '',
    version: '1.0.0',
    build: '1',
    reactNative: '0.0.0',
    metroPort: 0,
    hosts: {},
    env: {},
    remoteConfig: {},
};
export const settings = {
    ...NONE,
    ...globalThis.storyPage,
};
