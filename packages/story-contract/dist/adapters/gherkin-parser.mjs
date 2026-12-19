import { AstBuilder, GherkinClassicTokenMatcher, Parser } from '@cucumber/gherkin';
import { IdGenerator, } from '@cucumber/messages';
import { fail } from '../domain/errors.mjs';
import { scenarioHash, } from '../domain/story.mjs';
const argumentOf = ({ docString, dataTable }) => {
    if (docString)
        return {
            kind: 'docString',
            content: docString.content,
            mediaType: docString.mediaType ?? null,
        };
    if (dataTable)
        return {
            kind: 'dataTable',
            rows: dataTable.rows.map((row) => row.cells.map((cell) => cell.value)),
        };
    return null;
};
/** A step as the domain keeps it: the keyword trimmed, the argument only when there is one. */
const toStep = (step) => {
    const plain = { keyword: step.keyword.trim(), text: step.text };
    const argument = argumentOf(step);
    return argument === null ? plain : { ...plain, argument };
};
const names = (tags) => tags.map((tag) => tag.name);
const PLACEHOLDER = /<([^<>]+)>/g;
/** The text with each placeholder its row fills in; one the row does not fill fails. */
const fill = (text, row, where) => text.replace(PLACEHOLDER, (whole, name) => {
    const value = row.get(name);
    return value ?? fail('invalid-feature', `${where}: no Examples column fills ${whole}`);
});
const filledArgument = (argument, row, where) => argument.kind === 'docString'
    ? { ...argument, content: fill(argument.content, row, where) }
    : {
        ...argument,
        rows: argument.rows.map((cells) => cells.map((cell) => fill(cell, row, where))),
    };
const filledStep = (step, row, where) => {
    const text = fill(step.text, row, where);
    return step.argument === undefined
        ? { ...step, text }
        : { ...step, text, argument: filledArgument(step.argument, row, where) };
};
const scenarioOf = (name, steps, { before, tags }) => ({
    name,
    steps,
    hash: scenarioHash(name, steps),
    ...(before.length === 0 ? {} : { background: before.length }),
    ...(tags.length === 0 ? {} : { tags }),
});
/** Each Examples row as its column values, by column name, with its Examples' tags. */
const rowsOf = (outline, where) => {
    if (outline.examples.length === 0)
        fail('invalid-feature', `${where}: a Scenario Outline needs Examples`);
    return outline.examples.flatMap((examples) => {
        const header = examples.tableHeader?.cells.map((cell) => cell.value);
        if (header === undefined)
            return fail('invalid-feature', `${where}: Examples without a header row`);
        return examples.tableBody.map((row) => ({
            row: new Map(row.cells.map((cell, index) => [String(header[index]), cell.value])),
            tags: names(examples.tags),
        }));
    });
};
/** One scenario per row: the outline's name with the row's values, so each slug is its own. */
const expandOutline = (outline, inherited, path) => {
    const where = `${path}: "${outline.name}"`;
    return rowsOf(outline, where).map(({ row, tags }) => {
        const values = [...row].map(([column, value]) => `${column} ${value}`).join(', ');
        const steps = [...inherited.before, ...outline.steps.map(toStep)].map((step) => filledStep(step, row, where));
        return scenarioOf(`${fill(outline.name, row, where)} (${values})`, steps, {
            ...inherited,
            tags: [...inherited.tags, ...tags],
        });
    });
};
/** A Scenario Outline (or Template) expands by its Examples; a plain Scenario is as it is. */
const OUTLINE = /^Scenario (?:Outline|Template)$/;
const toScenarios = (scenario, inherited, path) => {
    const own = { ...inherited, tags: [...inherited.tags, ...names(scenario.tags)] };
    return OUTLINE.test(scenario.keyword.trim())
        ? expandOutline(scenario, own, path)
        : [scenarioOf(scenario.name, [...inherited.before, ...scenario.steps.map(toStep)], own)];
};
/** The Background steps among the children, before every scenario's own. */
const backgroundOf = (children) => children.flatMap((child) => (child.background ? child.background.steps.map(toStep) : []));
/**
 * The scenarios of a feature or Rule, in file order, each with the Backgrounds before it and
 * the tags of the Rule it is in, then its own (and its Examples'); the Feature's tags are the
 * feature's, not repeated on each scenario.
 */
const scenariosOf = (children, inherited, path) => {
    const here = { ...inherited, before: [...inherited.before, ...backgroundOf(children)] };
    // A child is a Background (taken above), a Scenario or a Rule: Gherkin has no other.
    return children.flatMap((child) => {
        if (child.scenario)
            return toScenarios(child.scenario, here, path);
        return child.rule
            ? scenariosOf(child.rule.children, { ...here, tags: [...here.tags, ...names(child.rule.tags)] }, path)
            : [];
    });
};
const parseDocument = (path, text) => {
    const parser = new Parser(new AstBuilder(IdGenerator.incrementing()), new GherkinClassicTokenMatcher());
    try {
        return parser.parse(text);
    }
    catch (error) {
        return fail('invalid-feature', `${path}: ${error.message}`);
    }
};
/** Cucumber's own Gherkin parser: a file it reads is a file every Cucumber tool reads. */
export const parseFeature = (path, text) => {
    const feature = parseDocument(path, text).feature;
    if (feature === undefined)
        return fail('invalid-feature', `${path}: no Feature`);
    return {
        name: feature.name,
        tags: feature.tags.map((tag) => tag.name),
        scenarios: scenariosOf(feature.children, { before: [], tags: [] }, path),
    };
};
export const gherkinParser = () => ({ parse: parseFeature });
