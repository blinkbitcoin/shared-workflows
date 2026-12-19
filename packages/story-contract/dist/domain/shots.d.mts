import type { SourceFile } from './source.mts';
/** Why upstream has no screenshot of a story, from its no_shots.json. */
export type NoShot = {
    readonly kind: string;
    readonly reason: string;
};
export type ShotMode = 'copy' | 'link';
/** Whether the shots are copied in or linked to upstream, and what decided it. */
export type ShotPlan = {
    readonly mode: ShotMode;
    readonly count: number;
    readonly bytes: number;
    readonly limitBytes: number;
};
export declare const planShots: (shots: readonly SourceFile[], limitBytes: number) => ShotPlan;
/** The shot file names of each story, in name order; files of no story are left out. */
export declare const shotsByStory: (shots: readonly SourceFile[]) => ReadonlyMap<string, string[]>;
export declare const parseNoShots: (text: string) => ReadonlyMap<string, NoShot>;
