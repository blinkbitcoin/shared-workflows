export declare const fileSystem: {
    DocumentDirectoryPath: "/data/documents";
    CachesDirectoryPath: "/data/caches";
    TemporaryDirectoryPath: "/data/temp";
    exists: (path: string) => Promise<boolean>;
    mkdir: (path: string) => Promise<undefined>;
    unlink: (path: string) => Promise<void>;
    moveFile: (from: string, to: string) => Promise<void>;
    readFile: (path: string, encoding?: BufferEncoding) => Promise<string>;
    read: (path: string, length?: number, position?: number, encoding?: BufferEncoding) => Promise<string>;
    writeFile: (path: string, contents: string, encoding?: BufferEncoding) => Promise<void>;
    readDir: (path: string) => Promise<{
        name: string;
        path: string;
        size: number;
        mtime: Date;
        isFile: () => boolean;
        isDirectory: () => boolean;
    }[]>;
    stat: (path: string) => Promise<{
        path: string;
        size: number;
        mtime: Date;
        ctime: Date;
        isFile: () => boolean;
        isDirectory: () => boolean;
    }>;
};
/** The library as a module: its default export, and the folders by name. */
export declare const fileSystemModule: {
    __esModule: boolean;
    default: {
        DocumentDirectoryPath: "/data/documents";
        CachesDirectoryPath: "/data/caches";
        TemporaryDirectoryPath: "/data/temp";
        exists: (path: string) => Promise<boolean>;
        mkdir: (path: string) => Promise<undefined>;
        unlink: (path: string) => Promise<void>;
        moveFile: (from: string, to: string) => Promise<void>;
        readFile: (path: string, encoding?: BufferEncoding) => Promise<string>;
        read: (path: string, length?: number, position?: number, encoding?: BufferEncoding) => Promise<string>;
        writeFile: (path: string, contents: string, encoding?: BufferEncoding) => Promise<void>;
        readDir: (path: string) => Promise<{
            name: string;
            path: string;
            size: number;
            mtime: Date;
            isFile: () => boolean;
            isDirectory: () => boolean;
        }[]>;
        stat: (path: string) => Promise<{
            path: string;
            size: number;
            mtime: Date;
            ctime: Date;
            isFile: () => boolean;
            isDirectory: () => boolean;
        }>;
    };
    DocumentDirectoryPath: "/data/documents";
    CachesDirectoryPath: "/data/caches";
    TemporaryDirectoryPath: "/data/temp";
};
