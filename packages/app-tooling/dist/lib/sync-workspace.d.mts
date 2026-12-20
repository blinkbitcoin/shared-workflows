/** The file pnpm reads its settings from. */
export declare const WORKSPACE = "pnpm-workspace.yaml";
/**
 * pnpm-workspace.yaml (`text`, null when there is none) with an allowBuilds
 * entry for each of `names` it lacks, as `{ text, added, manual }`: `text` is
 * null when nothing is to change, `added` the names written, and `manual` a
 * line for a human when allowBuilds is written in a form this does not extend
 * (an inline mapping).
 */
export declare function workspaceWithBuilds(text: any, names: any): {
    text: null;
    added: never[];
    manual: null;
} | {
    text: string;
    added: any;
    manual: null;
} | {
    text: null;
    added: never[];
    manual: string;
};
