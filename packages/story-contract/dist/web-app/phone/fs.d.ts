export declare const DocumentDirectoryPath = "/data/documents";
export declare const CachesDirectoryPath = "/data/caches";
export declare const TemporaryDirectoryPath = "/data/temp";
type Encoding = 'utf8' | 'base64' | 'ascii';
declare const _default: {
    DocumentDirectoryPath: string;
    CachesDirectoryPath: string;
    TemporaryDirectoryPath: string;
    exists: (path: string) => Promise<boolean>;
    mkdir: (path: string) => Promise<void>;
    unlink: (path: string) => Promise<void>;
    moveFile: (from: string, to: string) => Promise<void>;
    readFile: (path: string, encoding?: Encoding) => Promise<string>;
    read: (path: string, length?: number, position?: number, encoding?: Encoding) => Promise<string>;
    writeFile: (path: string, text: string, encoding?: Encoding) => Promise<void>;
    appendFile: (path: string, text: string, encoding?: Encoding) => Promise<void>;
    /** What is right in the folder, by name; what is deeper is in the folders it lists. */
    readDir: (path: string) => Promise<{
        path: string;
        name: string;
        size: number;
        mtime: Date;
        ctime: Date;
        isFile: () => boolean;
        isDirectory: () => boolean;
    }[]>;
    stat: (path: string) => Promise<{
        path: string;
        name: string;
        size: number;
        mtime: Date;
        ctime: Date;
        isFile: () => boolean;
        isDirectory: () => boolean;
    }>;
};
export default _default;
