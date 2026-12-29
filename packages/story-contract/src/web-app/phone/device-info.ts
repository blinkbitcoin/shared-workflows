import { settings } from './settings.ts';

const { version, build } = settings;
export const getReadableVersion = () => `${version}.${build}`;
export const getBuildNumber = () => build;
export const getVersion = () => version;
export default { getReadableVersion, getBuildNumber, getVersion };
