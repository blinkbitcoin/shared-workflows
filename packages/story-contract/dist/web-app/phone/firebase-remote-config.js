// Firebase Remote Config as a phone that fetched it has it: the defaults the app ships, and
// over them what the app's settings say the console sets.
import { settings } from './settings.js';
const CONSOLE = settings.remoteConfig;
const TRUE = ['1', 'true', 't', 'yes', 'y', 'on'];
const config = {
    defaultConfig: {},
    settings: {},
    lastFetchStatus: 'no_fetch_yet',
    fetchTimeMillis: -1,
};
const sourceOf = (key) => {
    if (config.lastFetchStatus === 'success' && key in CONSOLE)
        return 'remote';
    return key in config.defaultConfig ? 'default' : 'static';
};
const textOf = (key) => {
    const source = sourceOf(key);
    if (source === 'remote')
        return CONSOLE[key];
    return source === 'default' ? String(config.defaultConfig[key]) : '';
};
export const getRemoteConfig = () => config;
export const getValue = (_config, key) => ({
    asBoolean: () => TRUE.includes(textOf(key).toLowerCase()),
    asNumber: () => Number(textOf(key)) || 0,
    asString: () => textOf(key),
    getSource: () => sourceOf(key),
});
export const ensureInitialized = async () => { };
export const fetchAndActivate = async () => {
    config.lastFetchStatus = 'success';
    config.fetchTimeMillis = Date.now();
    return true;
};
export default getRemoteConfig;
