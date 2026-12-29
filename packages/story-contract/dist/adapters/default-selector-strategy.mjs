import { fail } from '../domain/errors.mjs';
import { selectorPattern } from '../domain/ir.mjs';
const pattern = (selector) => ({
    by: 'pattern',
    value: selectorPattern(selector),
});
/**
 * Text, accessibility labels and element ids as they are; a prefix or a pattern as the regular
 * expression the whole text must match. A design id has no strategy yet: the design
 * export (SVG/Figma) that maps it to the screen is a later phase (docs/roadmap.md).
 */
const TARGETS = {
    text: ({ value }) => ({ by: 'text', value }),
    dynamicText: ({ value }) => ({ by: 'text', value }),
    textStartsWith: pattern,
    textMatches: pattern,
    dynamicTextMatches: pattern,
    a11yLabel: ({ value }) => ({ by: 'label', value }),
    testId: ({ value }) => ({ by: 'id', value }),
    designId: ({ value }) => fail('unsupported', `designId selectors are not supported yet ("${value}"): a design-export strategy comes later`),
};
export const defaultSelectorStrategy = () => ({
    target: (selector) => TARGETS[selector.kind](selector),
});
