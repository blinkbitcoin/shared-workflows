export declare const fileSystem: {
    DocumentDirectoryPath: string;
    CachesDirectoryPath: string;
    TemporaryDirectoryPath: string;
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
