export type Fields = Readonly<Record<string, unknown>>;
/** A command by its name, with what it is told; null for one that is its name alone. */
export type NamedCommand = readonly [name: string, value: unknown];
export declare const unknown: (what: string) => never;
export declare const fieldsOf: (value: unknown) => Fields;
/** The value's fields, all of them known. */
export declare const known: (what: string, value: unknown, names: readonly string[]) => Fields;
/** The commands of a flow file, by name. */
export declare const readFlow: (file: string, text: string) => readonly unknown[];
/** An item of a flow's list, which is one command. */
export declare const commandOf: (item: unknown) => NamedCommand;
type Point = {
    readonly x: number;
    readonly y: number;
};
type Box = Point & {
    readonly width: number;
    readonly height: number;
};
/** `95%,50%`: a part of the box's width and height. Pixels are a phone's own, so they fail. */
export declare const pointIn: (point: unknown, box: Box) => Point;
/** A number a field gives, as itself or as text; undefined when it gives none. */
export declare const numberOf: (what: string, value: unknown) => number | undefined;
export {};
