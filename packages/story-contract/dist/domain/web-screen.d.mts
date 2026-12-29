export type Point = {
    readonly x: number;
    readonly y: number;
};
export type Box = Point & {
    readonly width: number;
    readonly height: number;
};
export type ScreenNode = {
    /** What the element reads: its text, its label, its hint and what is typed in it. */
    readonly texts: readonly string[];
    readonly id: string;
    readonly box: Box;
    /** A point of it nothing else covers, where a touch reaches it; null when it is out of view. */
    readonly at: Point | null;
    readonly clickable: boolean;
    readonly enabled: boolean;
    /** Whether a switch is on; null for what is not a switch. */
    readonly checked: boolean | null;
    /** The elements around it, by their place in the list. */
    readonly within: readonly number[];
    /** It is out of view only until a message over it has gone. */
    readonly behindMessage?: true;
};
/** What to look for, as a `SelectorStrategy` answers it. */
export type WebTarget = {
    readonly by: 'text' | 'label' | 'pattern' | 'id';
    readonly value: string;
};
export type Matches = {
    /** What a tap goes to first: what takes one, then the rest, each in screen order. */
    readonly nodes: readonly ScreenNode[];
    /** Whether the text is on screen only in another case than the one asked for. */
    readonly caseDiffers: boolean;
};
/** What is in view and reads as the target: in its own case, or failing that in any. */
export declare const matchesOf: (nodes: readonly ScreenNode[], target: WebTarget) => Matches;
/** Whether what a tap on the target would go to, were no message shown, is behind one. */
export declare const isBehindMessage: (nodes: readonly ScreenNode[], target: WebTarget) => boolean;
/** The target nearest below the anchor, or null. */
export declare const belowOf: (nodes: readonly ScreenNode[], target: WebTarget, anchor: WebTarget) => ScreenNode | null;
/** The switches the target labels: a row's title reads the same and is never one. */
export declare const switchesOf: (nodes: readonly ScreenNode[], target: WebTarget) => ScreenNode[];
/** Every text in view, once, in screen order: what a failed step says was there instead. */
export declare const screenTexts: (nodes: readonly ScreenNode[]) => string[];
