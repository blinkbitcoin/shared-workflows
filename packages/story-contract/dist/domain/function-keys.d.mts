import type { Range } from './coverage.mts';
import type { FunctionHits } from './coverage-merge.mts';
/** The text a range covers: lines from 1, columns from 0. */
export declare const textOf: (source: string, { start, end }: Range) => string;
/**
 * The key of each of a file's functions, in their order; null source: the file's text could
 * not be read, and an unnamed function falls back to its line. Two functions with the same
 * text in a file are told apart by their order (`~2`).
 */
export declare const functionKeys: (file: string, functions: readonly FunctionHits[], source: string | null) => string[];
