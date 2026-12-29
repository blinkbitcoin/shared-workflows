/** The file pnpm reads its settings from. */
export declare const WORKSPACE = "pnpm-workspace.yaml";
/** What to write to pnpm-workspace.yaml, as workspaceWithBuilds gives it. */
export interface WorkspaceBuilds {
    text: string | null;
    added: string[];
    manual: string | null;
}
/**
 * pnpm-workspace.yaml (`text`, null when there is none) with an allowBuilds
 * entry for each of `names` it lacks, as `{ text, added, manual }`: `text` is
 * null when nothing is to change, `added` the names written, and `manual` a
 * line for a human when allowBuilds is written in a form this does not extend
 * (an inline mapping).
 */
export declare function workspaceWithBuilds(text: string | null, names: string[]): WorkspaceBuilds;
