import type { Selector } from '../domain/ir.mts';
/** A Maestro command: a bare name (`back`) or a one-key mapping (`tapOn: …`). */
export type MaestroCommand = string | Readonly<Record<string, unknown>>;
type Command = MaestroCommand;
/** A text selector in the story's case alone, and the text as the story wrote it. */
export type ExactText = {
    readonly select: Readonly<Record<string, string>>;
    readonly text: string;
};
export type CaseContext = {
    readonly select: (selector: Selector) => Readonly<Record<string, string>>;
    /** The selector in the story's case alone; null for one that is not a plain text or label. */
    readonly exact: (selector: Selector) => ExactText | null;
};
/**
 * How long a flow lets the screen settle before a step that a screen still drawing would
 * fool: a scroll (which only moves down, so it passes a row drawn after it started), a check
 * that something is absent (true of anything not drawn yet) and a choice between texts that
 * differ in case. It returns as soon as the screen is still.
 */
export declare const SETTLE_MS = 5000;
export declare const SETTLE: Command;
/**
 * A tap on the text in the story's case when the screen has it, else on it in any case under
 * the fallback's label: decided once, before either taps, as the first tap changes the screen.
 */
export declare const tapCommands: (target: Selector, context: CaseContext) => readonly Command[];
/** Runs only when the text is not on screen in the story's case, so the run warns.
 *  Checks `visible` (fast when exact case matches) rather than `notVisible` (which polls
 *  5s and false-fails transient screens like Sent, Email verified, or toasts). */
export declare const caseCheck: (target: Selector, context: CaseContext) => readonly Command[];
/**
 * Scrolls to the text in the story's case; failing that, to it in any case, warned.
 * Checks whether the target is already visible first so `scrollUntilVisible` with
 * `centerElement: true` never swipes past elements already at the top of a scroll view.
 */
export declare const scrollCommands: (until: Selector, context: CaseContext, direction?: 'up' | 'down') => readonly Command[];
export {};
