import type { Runtime } from './runtime.mts';
export declare const RECORD_FILE = "files-run.json";
/** Tells the Jest configuration and the stories to note the files, and where. */
export declare const FILES_RUN_ENV = "STORY_FILES_RUN";
/** What a story came to on one phone, by the test that is its. */
type Came = {
    readonly name: string;
    readonly file: string;
    readonly status: string;
};
/** What a test ran of the app's files, and the texts it looked for. */
type Noted = {
    readonly files: Set<string>;
    readonly texts: Set<string>;
};
type NotedByTest = ReadonlyMap<string, Noted>;
/** What each test noted, by the test's path, on every phone it ran as. */
export declare const filesRunIn: ({ fs }: Runtime, directory: string) => Promise<NotedByTest>;
export declare const writeRecord: (runtime: Runtime, reports: string, { rows, ran }: {
    rows: readonly Came[];
    ran: NotedByTest;
}) => Promise<void>;
export {};
