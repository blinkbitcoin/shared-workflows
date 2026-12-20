import type { SourceFile, SourceSnapshot } from '../domain/source.mts';
import type { FileSystem } from '../ports/file-system.mts';
import type { ProcessRunner } from '../ports/process-runner.mts';
import type { StorySource } from '../ports/story-source.mts';
export type GitHubSourceOptions = {
    readonly repo: string;
    readonly path: string;
    /** Top-level Markdown files that are pages rather than areas of stories. */
    readonly pages?: readonly string[];
    readonly runner: ProcessRunner;
    readonly fs: FileSystem;
};
export declare const DEFAULT_PAGES: readonly string[];
/** Sorts the files of the source path into what an import does with each. */
export declare const classifySource: (files: readonly SourceFile[], pages: readonly string[]) => Omit<SourceSnapshot, 'repo' | 'sha' | 'path' | 'browseUrl'>;
export declare const remoteUrl: (repo: string) => string;
/** The commit `git ls-remote` lists for the ref, or undefined when it lists none. */
export declare const pickRef: (listing: string, ref: string) => string | undefined;
export declare const githubMarkdownSource: (options: GitHubSourceOptions) => StorySource;
