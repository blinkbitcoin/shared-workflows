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
/** The app's files each test ran, by the test's path, on every phone it ran as. */
export declare const filesRunIn: ({ fs }: Runtime, directory: string) => Promise<ReadonlyMap<string, ReadonlySet<string>>>;
export declare const writeRecord: (runtime: Runtime, reports: string, { rows, ran }: {
    rows: readonly Came[];
    ran: ReadonlyMap<string, ReadonlySet<string>>;
}) => Promise<void>;
export {};
