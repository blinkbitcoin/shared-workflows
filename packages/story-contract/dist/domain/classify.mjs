import { fail } from './errors.mjs';
import { namespaceSet, namespaceSetProblem, UNCLASSIFIED, } from './namespaces.mjs';
/** For a consumer without namespaces: every scenario one variant, in none. */
export const NO_NAMESPACE = { namespaces: [], by: null, stale: null };
const UNCLASSIFIED_SCENARIO = {
    namespaces: [UNCLASSIFIED],
    by: null,
    stale: null,
};
/** The namespace of each variant: null alone for a consumer without namespaces. */
export const variantNamespaces = (classification) => classification.namespaces.length === 0 ? [null] : classification.namespaces;
const record = (value, where, file) => typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value
    : fail('config', `${file}: ${where} must be an object`);
const toEntry = (config, file, [key, raw]) => {
    const fields = record(raw, key, file);
    const { hash, why } = fields;
    const problem = namespaceSetProblem(config.values, fields.namespaces);
    if (problem !== null)
        fail('config', `${file}: ${key}.namespaces ${problem}`);
    if (typeof hash !== 'string' || !hash.startsWith('sha256:'))
        fail('config', `${file}: ${key} needs the scenario hash it was reviewed against`);
    const entry = {
        namespaces: namespaceSet(config.values, fields.namespaces),
        hash,
        why: typeof why === 'string' ? why : '',
    };
    return [key, entry];
};
/** The overlay file's content; a missing file is an empty overlay. */
export const parseNamespaceOverlay = (config, file, raw) => {
    if (raw === null)
        return new Map();
    const scenarios = record(record(raw, 'the file', file).scenarios ?? {}, 'scenarios', file);
    return new Map(Object.entries(scenarios).map((item) => toEntry(config, file, item)));
};
/** The texts of a scenario each matched field of a rule tests: one of them must match. */
const FIELDS = {
    given: (facts) => facts.givens,
    tag: (facts) => facts.tags,
    feature: (facts) => [facts.feature],
    scenario: (facts) => [facts.scenario],
};
const ruleMatches = (rule, facts) => (rule.area === null || rule.area === facts.area) &&
    Object.entries(FIELDS).every(([field, texts]) => {
        const pattern = rule[field];
        return pattern === null || texts(facts).some((text) => pattern.test(text));
    });
const fromOverlay = (overlay, facts) => {
    const entry = overlay.get(facts.key);
    if (entry === undefined)
        return null;
    const stale = entry.hash === facts.hash
        ? null
        : {
            kind: 'classification',
            entry: `the namespace overlay's ${facts.key}`,
            was: entry.hash,
            now: facts.hash,
        };
    return { namespaces: entry.namespaces, by: 'overlay', stale };
};
const sameSet = (a, b) => a.length === b.length && a.every((name) => b.includes(name));
/**
 * The scenario's namespaces: the overlay's, else the first matching rule's, else
 * unclassified. A stale overlay entry holds the scenario for review, unless a rule now puts
 * it in the same namespaces (a Background added to the story names them): the review it had
 * still holds, and the rule says so.
 */
export const classify = (config, overlay) => (facts) => {
    const reviewed = fromOverlay(overlay, facts);
    const rule = config.rules.find((item) => ruleMatches(item, facts));
    const byRule = rule === undefined
        ? null
        : { namespaces: rule.namespaces, by: `rule: ${rule.name}`, stale: null };
    if (reviewed === null)
        return byRule ?? UNCLASSIFIED_SCENARIO;
    const confirmed = reviewed.stale !== null && byRule !== null && sameSet(byRule.namespaces, reviewed.namespaces);
    return confirmed ? { ...byRule, by: `${byRule.by}, as the overlay said` } : reviewed;
};
/**
 * Why the scenario is invalid under the consumer's namespace rules (`required`: nothing
 * classifies it), or null when it is not.
 */
export const namespaceProblem = (classification, config) => config?.required === true && classification.namespaces.includes(UNCLASSIFIED)
    ? `nothing says its kind of ${config.tag}: no namespace rule or overlay entry classifies it (contract.namespaces.required)`
    : null;
/** Overlay entries no scenario has, such as ones left by a renamed or removed scenario. */
export const overlayOrphans = (overlay, keys) => [...overlay.keys()]
    .filter((key) => !keys.has(key))
    .map((key) => ({ entry: `the namespace overlay's ${key}` }));
