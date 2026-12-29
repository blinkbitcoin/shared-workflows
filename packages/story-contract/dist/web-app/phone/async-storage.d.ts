declare const storage: {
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
export default storage;
export declare const createAsyncStorage: () => {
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
