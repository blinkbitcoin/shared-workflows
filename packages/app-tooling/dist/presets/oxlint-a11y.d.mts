/** The options of a11y/accessible-name. Each list replaces the default when passed to the rule itself; the oxlint preset's `a11y` option adds to the defaults instead. */
export interface A11yOptions {
    /** Components that are always controls, pressable or toggled, whatever their props. */
    controls: string[];
    /** Props that make any other component (bar a text component) a control. */
    interactionProps: string[];
    /** Text inputs: named by a name prop or one of `inputNameProps`. */
    inputs: string[];
    /** Non-text elements: named by a name prop, or marked decorative. */
    images: string[];
    /** A regular expression: a component imported from a module that matches it (an SVG file) is an image too. Empty: none. */
    imageModules: string;
    /** Components that render their children as visible text. */
    textComponents: string[];
    /**
     * Components that give themselves a name, checked where they are written:
     * one inside a control is its text, and one with an interaction prop needs no
     * name from its caller.
     */
    namedComponents: string[];
    /** Props that are an accessible name on any element. */
    nameProps: string[];
    /** Components whose `alt` prop is their accessible name: React Native's `Image` (0.71 and later). */
    altComponents: string[];
    /** Props a control renders as its visible text (a button's title). */
    textProps: string[];
    /** Props that name an input besides `nameProps`: its placeholder, its visible label. */
    inputNameProps: string[];
    /** Functions whose result, spread into an element's props, carries a name. */
    labelFunctions: string[];
    /** A regular expression: files the rule skips, matched against the file name. Empty: none. */
    ignore: string;
}
export declare const DEFAULT_OPTIONS: A11yOptions;
export declare const MESSAGES: Record<'control' | 'input' | 'image', string>;
/** `Text`, `ListItem.Title`: the name an element is written with. */
export declare const elementName: (name: {
    type: string;
    name?: string;
    object?: unknown;
    property?: unknown;
}) => string;
/**
 * The options' JSON schema, from the defaults: each list an array of names,
 * each pattern a string, nothing else. oxlint checks options set in `rules`
 * against it, so a string where a list belongs, or a misspelt option, stops
 * the run instead of matching substrings or being ignored.
 */
export declare const OPTIONS_SCHEMA: {
    type: 'object';
    properties: Record<keyof A11yOptions, object>;
    additionalProperties: false;
};
declare const plugin: {
    meta: {
        name: string;
    };
    rules: Record<string, unknown>;
};
export default plugin;
