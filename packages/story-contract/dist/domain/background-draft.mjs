import { UNCLASSIFIED } from './namespaces.mjs';
/*
 * Drafting the Background a story lacks (`story-contract backgrounds`), for its author to
 * review and take upstream. A story whose every scenario runs in one namespace gets a
 * Background with that namespace's Given (`contract.background.givens`). A story whose
 * scenarios run in several gets a `Rule:` per namespace, each with its own Background, its
 * scenarios under the Rules of the namespaces they run in (one that runs in two is in both,
 * its name saying which, as a story's scenario names must differ). Anything else is left to a
 * person, saying why: a scenario nothing classifies, or a namespace the config gives no
 * Given for.
 */
export const DRAFT_KINDS = ['valid', 'drafted', 'rules', 'unclassified', 'no-given'];
const kindOf = (input, namespaces, givens) => {
    if (input.scenarios.every((scenario) => !scenario.invalid))
        return 'valid';
    if (namespaces.includes(UNCLASSIFIED))
        return 'unclassified';
    if (namespaces.some((name) => !givens.has(name)))
        return 'no-given';
    return namespaces.length === 1 ? 'drafted' : 'rules';
};
export const draftFor = (input, givens) => {
    const namespaces = [...new Set(input.scenarios.flatMap((scenario) => scenario.namespaces))];
    const kind = kindOf(input, namespaces, givens);
    const given = (name) => String(givens.get(name));
    return {
        id: input.id,
        kind,
        namespaces,
        given: kind === 'drafted' ? given(String(namespaces[0])) : null,
        rules: kind === 'rules'
            ? namespaces.map((namespace) => ({ namespace, given: given(namespace) }))
            : [],
    };
};
const indentOf = (line) => line.slice(0, line.length - line.trimStart().length);
/** Where a Feature's Background goes: before its first scenario, rule or tag line. */
const BODY = /^\s*(?:Scenario(?: Outline| Template)?:|Example:|Rule:|@)/;
const BACKGROUND = /^\s*Background:/;
/**
 * A story's Gherkin with the Given first in its Background: added to the one it has, or in
 * a new Background before its first scenario, indented as that scenario is.
 */
export const withBackground = (gherkin, given) => {
    const existing = gherkin.findIndex((line) => BACKGROUND.test(line));
    if (existing !== -1) {
        const indent = `${indentOf(String(gherkin[existing]))}  `;
        return [
            ...gherkin.slice(0, existing + 1),
            `${indent}Given ${given}`,
            ...gherkin.slice(existing + 1),
        ];
    }
    const first = gherkin.findIndex((line) => BODY.test(line));
    const at = first === -1 ? gherkin.length : first;
    const indent = first === -1 ? '  ' : indentOf(String(gherkin[first]));
    return [
        ...gherkin.slice(0, at),
        `${indent}Background:`,
        `${indent}  Given ${given}`,
        '',
        ...gherkin.slice(at),
    ];
};
const SCENARIO = /^\s*(?:Scenario(?: Outline| Template)?|Example):/;
const TAG = /^\s*@/;
const RULE = /^\s*Rule:/;
/**
 * The scenarios of a story's Gherkin, each with the tag lines above it, and what comes before
 * them; null for one with Rules already, which a person drafts.
 */
/** Where each scenario's lines start: its first tag line, else its keyword line. */
const blockStarts = (lines) => lines.flatMap((line, index) => {
    const opens = TAG.test(line) || SCENARIO.test(line);
    const previous = lines.slice(0, index).findLast((other) => other.trim() !== '') ?? '';
    return opens && !TAG.test(previous) ? [index] : [];
});
export const scenarioBlocks = (gherkin) => {
    if (gherkin.some((line) => RULE.test(line)))
        return null;
    const start = gherkin.findIndex((line) => BODY.test(line));
    if (start === -1)
        return { header: [...gherkin], scenarios: [] };
    const body = gherkin.slice(start);
    const starts = blockStarts(body);
    return {
        header: gherkin.slice(0, start),
        scenarios: starts.map((from, index) => body.slice(from, starts[index + 1] ?? body.length)),
    };
};
const NAMED = /^(\s*)(Scenario Outline|Scenario Template|Scenario|Example):\s*(.*)$/;
/** A scenario's lines inside a Rule: indented a step further, its name saying its namespace. */
const inRule = (lines, namespace) => lines.map((line) => {
    const named = NAMED.exec(line);
    const text = named === null ? line : `${named[1]}${named[2]}: ${named[3]} (${namespace})`;
    return text.trim() === '' ? text : `  ${text}`;
});
const trimEnd = (lines) => {
    const last = lines.findLastIndex((line) => line.trim() !== '');
    return lines.slice(0, last + 1);
};
/**
 * A story's Gherkin as a Rule per namespace, each with a Background setting it and the
 * scenarios that run in it (each scenario's namespaces, in order).
 */
export const withRules = (blocks, namespaces, rules) => {
    const indent = indentOf(String(blocks.scenarios[0]?.find((line) => line.trim() !== '') ?? '  '));
    return [
        ...trimEnd(blocks.header),
        ...rules.flatMap(({ namespace, given }) => [
            '',
            `${indent}Rule: ${namespace}`,
            '',
            `${indent}  Background:`,
            `${indent}    Given ${given}`,
            ...blocks.scenarios.flatMap((lines, index) => namespaces[index]?.includes(namespace) === true
                ? ['', ...inRule(trimEnd(lines), namespace)]
                : []),
        ]),
    ];
};
const GHERKIN_OPEN = /^```gherkin\s*$/;
const FENCE_CLOSE = /^```\s*$/;
/** The gherkin block under a heading: the lines between its fences, as indexes. */
const blockAfter = (lines, heading) => {
    const open = lines.findIndex((line, index) => index >= heading && GHERKIN_OPEN.test(line));
    const close = lines.findIndex((line, index) => index > open && FENCE_CLOSE.test(line));
    return { open, close };
};
/**
 * An area file with each patched story's Background drafted in. Patches go last line first,
 * so each one's line still holds when it is applied.
 */
export const patchArea = (text, patches) => {
    let lines = text.split('\n');
    for (const { line, gherkin } of patches.toSorted((a, b) => b.line - a.line)) {
        const { open, close } = blockAfter(lines, line - 1);
        lines = [...lines.slice(0, open + 1), ...gherkin, ...lines.slice(close)];
    }
    return lines.join('\n');
};
