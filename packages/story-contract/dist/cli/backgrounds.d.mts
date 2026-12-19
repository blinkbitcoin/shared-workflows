import type { Command } from './run.mts';
/** Where the drafted area files go, under the output directory; meant to be ignored by git. */
export declare const DRAFTS_DIR = ".cache/backgrounds";
export declare const BACKGROUNDS_REPORT = "backgrounds.md";
/** Drafts the Backgrounds stories lack, into their area files, for upstream. */
export declare const backgroundsCommand: Command;
