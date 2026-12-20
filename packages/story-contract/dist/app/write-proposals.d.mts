import type { Override } from '../domain/override.mts';
import type { FileSystem } from '../ports/file-system.mts';
import type { CheckedStep, Rejected } from './check-steps.mts';
export declare const PROPOSED = "proposed";
export declare const REJECTED = "rejected";
export type ProposalDirs = {
    readonly steps: string;
    readonly overrides: string;
    /** Absolute paths the generated test imports: the testing helpers, the app's strings and map. */
    readonly testing: string;
    readonly strings: string | null;
    readonly appMap: string | null;
};
export declare const proposedDir: (directory: string) => string;
export declare const rejectedFile: (directory: string, batch: string) => string;
export declare const moduleFile: (dirs: ProposalDirs, batch: string) => string;
/** The test file beside a step module: `x.mts` → `x.test.mts`. */
export declare const testFileOf: (module: string) => string;
export declare const writeStepModule: (fs: FileSystem, dirs: ProposalDirs, module: {
    readonly batch: string;
    readonly text: string;
    readonly steps: readonly CheckedStep[];
}) => Promise<string[]>;
export declare const writeOverrides: (fs: FileSystem, directory: string, overrides: {
    readonly valid: readonly Override[];
    readonly render: (o: Override) => string;
}) => Promise<string[]>;
/** The rejected proposals of a batch with their reasons, or nothing when there are none. */
export declare const writeRejected: (fs: FileSystem, file: string, report: {
    readonly batch: string;
    readonly rejected: readonly Rejected[];
}) => Promise<string[]>;
