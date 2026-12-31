/** From here on they are noted; called before any of the app is loaded. */
export declare const noteFilesRun: () => void;
/** Something looked for on screen, as a generated test writes it: its own, a fixture's, a way back. */
export declare const noteLookedFor: (target: {
    text: string;
} | {
    pattern: string;
}) => void;
/** Leaves the note of the story that just passed: its test, and what ran in it. */
export declare const keepFilesRun: () => void;
