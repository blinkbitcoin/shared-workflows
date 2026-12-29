/** The one every app has, and those it names itself, each apart from the others. */
declare const _default: {
    getItem: (k: string) => Promise<string | null>;
    setItem: (k: string, v: string) => Promise<void>;
    removeItem: (k: string) => Promise<void>;
    getMany: (ks: string[]) => Promise<{
        [k: string]: string | null;
    }>;
    setMany: (vs: Record<string, string>) => Promise<void>;
    removeMany: (ks: string[]) => Promise<void>;
    getAllKeys: () => Promise<string[]>;
    clear: () => Promise<void>;
};
export default _default;
export declare const createAsyncStorage: (name: string) => {
    getItem: (k: string) => Promise<string | null>;
    setItem: (k: string, v: string) => Promise<void>;
    removeItem: (k: string) => Promise<void>;
    getMany: (ks: string[]) => Promise<{
        [k: string]: string | null;
    }>;
    setMany: (vs: Record<string, string>) => Promise<void>;
    removeMany: (ks: string[]) => Promise<void>;
    getAllKeys: () => Promise<string[]>;
    clear: () => Promise<void>;
};
