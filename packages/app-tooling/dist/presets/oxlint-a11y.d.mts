/**
 * @typedef {object} Options
 * @property {string[]} controls Components that are always controls, pressable or toggled, whatever their props.
 * @property {string[]} interactionProps Props that make any other component (bar a text component) a control.
 * @property {string[]} inputs Text inputs: named by a name prop or one of `inputNameProps`.
 * @property {string[]} images Non-text elements: named by a name prop, or marked decorative.
 * @property {string} imageModules A component imported from a module that matches this (an SVG file) is an image too. Empty: none.
 * @property {string[]} textComponents Components that render their children as visible text.
 * @property {string[]} namedComponents Components that give themselves a name, checked where they are written:
 *   one inside a control is its text, and one with an interaction prop needs no name from its caller.
 * @property {string[]} nameProps Props that are an accessible name on any element.
 * @property {string[]} altComponents Components whose `alt` prop is their accessible name: React Native's `Image` (0.71 and later).
 * @property {string[]} textProps Props a control renders as its visible text (a button's title).
 * @property {string[]} inputNameProps Props that name an input besides `nameProps`: its placeholder, its visible label.
 * @property {string[]} labelFunctions Functions whose result, spread into an element's props, carries a name.
 * @property {string} ignore Files the rule skips, matched against the file name. Empty: none.
 */
/** @type {Options} */
export declare const DEFAULT_OPTIONS: {
    controls: string[];
    interactionProps: string[];
    inputs: string[];
    images: string[];
    imageModules: string;
    textComponents: string[];
    namedComponents: never[];
    nameProps: string[];
    altComponents: string[];
    textProps: string[];
    inputNameProps: string[];
    labelFunctions: never[];
    ignore: string;
};
export declare const MESSAGES: {
    control: string;
    input: string;
    image: string;
};
/** `Text`, `ListItem.Title`: the name an element is written with. */
export declare const elementName: (name: any) => any;
/**
 * The options' JSON schema, from the defaults: each list an array of names,
 * each pattern a string, nothing else. oxlint checks options set in `rules`
 * against it, so a string where a list belongs, or a misspelt option, stops
 * the run instead of matching substrings or being ignored.
 */
export declare const OPTIONS_SCHEMA: {
    type: string;
    properties: {
        [k: string]: {
            type: string;
            items?: undefined;
        } | {
            type: string;
            items: {
                type: string;
            };
        };
    };
    additionalProperties: boolean;
};
declare const _default: {
    meta: {
        name: string;
    };
    rules: {
        'accessible-name': {
            meta: {
                type: string;
                docs: {
                    description: string;
                };
                messages: {
                    control: string;
                    input: string;
                    image: string;
                };
                schema: {
                    type: string;
                    properties: {
                        [k: string]: {
                            type: string;
                            items?: undefined;
                        } | {
                            type: string;
                            items: {
                                type: string;
                            };
                        };
                    };
                    additionalProperties: boolean;
                }[];
            };
            create(context: any): {
                ImportDeclaration?: undefined;
                JSXElement?: undefined;
            } | {
                ImportDeclaration(node: any): void;
                JSXElement(element: any): void;
            };
        };
    };
};
export default _default;
