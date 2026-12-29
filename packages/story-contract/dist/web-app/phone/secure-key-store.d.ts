export { ACCESSIBLE } from './keychain.ts';
declare const _default: {
    get: (k: string) => Promise<string>;
    set: (k: string, v: string) => Promise<string>;
    remove: (k: string) => Promise<string>;
    setResetOnAppUninstallTo: () => boolean;
};
export default _default;
