import { backgroundProblem } from '../domain/background.mjs';
import { draftFor, patchArea, scenarioBlocks, withBackground, withRules, } from '../domain/background-draft.mjs';
import { scenarioSlugs } from '../domain/flows.mjs';
import { toBytes, toText } from '../domain/text.mjs';
/** Each scenario's namespaces, and whether it is invalid, in the story's order. */
const scenariosOf = (story, outcomes) => story.scenarios.map((scenario) => {
    const variants = outcomes.filter((outcome) => outcome.storyId === story.entry.id && outcome.slug === scenario.slug);
    return {
        namespaces: variants.flatMap((outcome) => outcome.namespace ?? []),
        invalid: variants.some((outcome) => outcome.status.kind === 'invalid'),
    };
});
const parse = (deps, id, lines) => deps.features.parse(`${id}.feature`, lines.join('\n')).scenarios;
/** Each scenario block's namespaces (those of the scenarios it expands to, which must agree). */
const blocksOf = (deps, blocks, each) => {
    let next = 0;
    return blocks.map((lines) => {
        const count = parse(deps, 'block', ['Feature: block', ...lines]).length;
        const expanded = each.slice(next, next + count);
        next += count;
        const [first, ...rest] = expanded;
        // A Rule holds a scenario that runs somewhere: one that expands to none would be lost.
        if (first === undefined)
            throw new Error('a Scenario Outline with no Examples rows');
        if (rest.some((names) => names.join() !== first.join()))
            throw new Error('an outline whose rows run in different namespaces');
        return { namespaces: first, count };
    });
};
/** The namespace each scenario of the drafted Gherkin is under, in its order: its Rule's. */
const ruleOrder = (draft, blocks) => draft.rules.flatMap(({ namespace }) => blocks.flatMap((block) => block.namespaces.includes(namespace)
    ? Array.from({ length: block.count }, () => namespace)
    : []));
/** The story's Gherkin as drafted, or why it cannot be. */
const draftGherkin = (deps, draft, { story, each }) => {
    if (draft.kind === 'drafted')
        return { gherkin: withBackground(story.gherkin, String(draft.given)), meant: new Map() };
    const blocks = scenarioBlocks(story.gherkin);
    if (blocks === null)
        throw new Error('it has Rules already');
    const parts = blocksOf(deps, blocks.scenarios, each);
    const gherkin = withRules(blocks, parts.map((part) => part.namespaces), draft.rules);
    const order = ruleOrder(draft, parts);
    const meant = new Map(parse(deps, story.id, gherkin).map(({ name }, index) => [name, String(order[index])]));
    return { gherkin, meant };
};
/** Why the drafted Gherkin fails the Background rules, or null when it passes. */
const ruleProblem = (deps, request, drafted) => parse(deps, drafted.story.id, drafted.gherkin)
    .map((scenario) => backgroundProblem(scenario, request.background, request.namespaces))
    .find((problem) => problem !== null) ?? null;
/** The source's stories by id, each with the area file it is in, and the files' text. */
const upstreamStories = async (deps, sha) => {
    const snapshot = await deps.source.fetch(sha);
    return {
        areas: new Map(snapshot.areas.map((file) => [file.name, toText(file.bytes)])),
        stories: new Map(snapshot.areas.flatMap((file) => deps.parser.parse(file).stories.map((story) => [story.id, story]))),
    };
};
/** One draft made and checked against its upstream story; throws why it cannot be. */
const makeDraft = (deps, request, { draft, upstream }) => {
    const story = upstream.get(draft.id);
    if (story === undefined)
        throw new Error(`${draft.id} is not in the source at ${request.sha}`);
    const imported = request.stories.find((one) => one.entry.id === draft.id);
    const each = scenariosOf(imported, request.outcomes).map((scenario) => scenario.namespaces);
    const made = { draft, story, ...draftGherkin(deps, draft, { story, each }) };
    const problem = ruleProblem(deps, request, made);
    if (problem !== null)
        throw new Error(problem);
    return made;
};
const checkDrafts = (deps, request, { drafts, upstream, }) => {
    const checked = { drafted: [], rejected: [] };
    for (const draft of drafts)
        try {
            checked.drafted.push(makeDraft(deps, request, { draft, upstream }));
        }
        catch (error) {
            checked.rejected.push({ id: draft.id, reason: error.message });
        }
    return checked;
};
/** The story as an import of its drafted Gherkin would read it. */
const asImported = (deps, story, drafted) => {
    const scenarios = parse(deps, story.entry.id, drafted.gherkin);
    const slugs = scenarioSlugs(story.entry.id, scenarios.map((scenario) => scenario.name));
    return {
        ...story,
        scenarios: scenarios.map((scenario, index) => ({ ...scenario, slug: String(slugs[index]) })),
    };
};
const resolveWith = (deps, request, drafted) => {
    const byId = new Map(drafted.map((one) => [one.draft.id, one]));
    return deps.resolve(request.stories.map((story) => {
        const one = byId.get(story.entry.id);
        return one === undefined ? story : asImported(deps, story, one);
    }));
};
/** The drafts a scenario of which an import would put in another namespace than its Rule's. */
const misplaced = (drafted, outcomes) => drafted.flatMap(({ draft, meant }) => {
    const wrong = outcomes.find((outcome) => outcome.storyId === draft.id &&
        meant.has(outcome.scenario) &&
        outcome.namespace !== meant.get(outcome.scenario));
    return wrong === undefined
        ? []
        : [
            {
                id: draft.id,
                reason: `"${wrong.scenario}" would run in ${wrong.namespace}, not its Rule's namespace`,
            },
        ];
});
const countByStatus = (outcomes) => {
    const counts = {};
    for (const { status } of outcomes)
        counts[status.kind] = (counts[status.kind] ?? 0) + 1;
    return counts;
};
const writeAreas = async (deps, request, { drafted, areas, }) => {
    const patches = new Map();
    for (const { story, gherkin } of drafted)
        patches.set(story.origin.file, [
            ...(patches.get(story.origin.file) ?? []),
            { line: story.origin.line, gherkin },
        ]);
    for (const [file, list] of patches)
        await deps.fs.write(`${request.out}/${file}`, toBytes(patchArea(String(areas.get(file)), list)));
    return [...patches.keys()].toSorted();
};
export const draftBackgrounds = async (deps, request) => {
    const drafts = request.stories.map((story) => draftFor({ id: story.entry.id, scenarios: scenariosOf(story, request.outcomes) }, request.background.givens));
    const upstream = await upstreamStories(deps, request.sha);
    const toDraft = drafts.filter((draft) => draft.kind === 'drafted' || draft.kind === 'rules');
    const checked = checkDrafts(deps, request, { drafts: toDraft, upstream: upstream.stories });
    const first = await resolveWith(deps, request, checked.drafted);
    const wrong = misplaced(checked.drafted, first);
    const kept = checked.drafted.filter((one) => !wrong.some((bad) => bad.id === one.draft.id));
    const after = wrong.length === 0 ? first : await resolveWith(deps, request, kept);
    return {
        drafts,
        rejected: [...checked.rejected, ...wrong],
        written: await writeAreas(deps, request, { drafted: kept, areas: upstream.areas }),
        before: countByStatus(request.outcomes),
        after: countByStatus(after),
    };
};
