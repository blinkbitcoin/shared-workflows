import { settings } from './settings.js';
const { version, build } = settings;
export const getReadableVersion = () => `${version}.${build}`;
export const getBuildNumber = () => build;
export const getVersion = () => version;
export default { getReadableVersion, getBuildNumber, getVersion };
