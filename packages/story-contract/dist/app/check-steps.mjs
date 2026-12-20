import { parseActions } from '../domain/override.mjs';
import { assembleModule, definitionProblem, } from '../domain/proposal-module.mjs';
import { describePending } from '../domain/resolution.mjs';
import { stepDefinitionsOf } from '../domain/step-definition.mjs';
import { parseStepLine, scenarioHash } from '../domain/story.mjs';
import { toBytes } from '../domain/text.mjs';
const why = (error) => error.message.split('\n', 1)[0];
const casesOf = (step, pending) => {
    if (step.examples.length === 0)
        throw new Error('has no example lines');
    return step.examples.map(({ line, actions }) => {
        if (!pending.has(line))
            throw new Error(`example "${line}" is not a pending line of the batch`);
        return [
            line,
            parseActions(`example "${line}"`, JSON.parse(actions)),
            pending.get(line) ?? null,
        ];
    });
};
const staticCheck = (step, pending) => {
    const problem = definitionProblem(step.definition);
    if (problem !== null)
        return { reason: `the definition ${problem}` };
    try {
        return { checked: { step, cases: casesOf(step, pending) } };
    }
    catch (error) {
        return { reason: why(error) };
    }
};
const assemble = (target, steps) => assembleModule({
    header: target.header,
    sources: target.sources,
    definitions: steps.map((item) => item.step.definition),
});
/**
 * Each definition with the type errors on its lines; when no definition holds one (an error
 * in the generated header), every definition takes them all, as nothing can be kept.
 */
const judge = (steps, ranges, errors) => {
    const judged = steps.map((item, index) => {
        const range = ranges[index];
        const own = errors.filter((error) => error.line >= range.first && error.line <= range.last);
        return { item, errors: own };
    });
    const blamed = judged.some((entry) => entry.errors.length > 0);
    return blamed ? judged : judged.map((entry) => ({ ...entry, errors }));
};
/** Drops the definitions the type checker faults, one round at a time, until none is. */
const typeCheck = async (deps, target, pass) => {
    let steps = pass.steps;
    while (steps.length > 0) {
        const { text, ranges } = assemble(target, steps);
        await deps.fs.write(target.file, toBytes(text));
        const all = await deps.typeChecker.check([target.file]);
        const errors = all.filter((error) => error.file === target.file);
        const judged = judge(steps, ranges, errors);
        for (const { item, errors: own } of judged.filter((entry) => entry.errors.length > 0))
            pass.rejected.push({
                proposal: item.step.definition,
                reason: `type error: ${own.map((error) => error.message).join('; ')}`,
            });
        steps = judged.filter((entry) => entry.errors.length === 0).map((entry) => entry.item);
        if (errors.length === 0)
            return steps;
    }
    return steps;
};
/** Object keys in order, so two action lists compare by content alone. */
const canonical = (value) => JSON.stringify(value, (_, inner) => inner !== null && typeof inner === 'object' && !Array.isArray(inner)
    ? Object.fromEntries(Object.entries(inner).toSorted(([a], [b]) => a.localeCompare(b)))
    : inner);
const testCase = async (resolver, [line, actions, namespace]) => {
    // An example is a pending line of the batch, so it always parses.
    const steps = [parseStepLine(line)];
    const resolution = await resolver.resolve({
        storyId: 'proposal',
        slug: 'proposal',
        namespace,
        scenario: { name: 'proposal', steps, hash: scenarioHash('proposal', steps) },
    });
    // The library resolver answers a plan or pending steps, never abstains.
    if (resolution.kind !== 'resolved')
        throw new Error(resolution.steps.map(describePending).join('; '));
    if (canonical(resolution.actions) !== canonical(actions))
        throw new Error(`"${line}" resolves to ${canonical(resolution.actions)}, not the proposed actions`);
};
const stepTest = async (deps, target, { item, checked }) => {
    const [definition] = stepDefinitionsOf(target.file, [item]);
    const resolver = deps.resolverFor([...target.live, definition]);
    for (const testcase of checked.cases)
        await testCase(resolver, testcase);
};
const tested = async (deps, target, pass) => {
    const loaded = (await deps.loader.load(target.file)).default;
    const items = Array.isArray(loaded) ? loaded : [];
    const valid = [];
    for (const [index, checked] of pass.steps.entries()) {
        try {
            await stepTest(deps, target, { item: items[index], checked });
            valid.push(checked);
        }
        catch (error) {
            pass.rejected.push({
                proposal: checked.step.definition,
                reason: `step tester: ${why(error)}`,
            });
        }
    }
    return valid;
};
export const checkSteps = async (deps, target, steps) => {
    const rejected = [];
    const candidates = steps.flatMap((step) => {
        const result = staticCheck(step, target.pendingLines);
        if ('checked' in result)
            return [result.checked];
        rejected.push({ proposal: step.definition, reason: result.reason });
        return [];
    });
    const typed = await typeCheck(deps, target, { steps: candidates, rejected });
    const valid = typed.length === 0 ? [] : await tested(deps, target, { steps: typed, rejected });
    if (valid.length === 0)
        await deps.fs.remove(target.file);
    return { valid, rejected, module: valid.length === 0 ? null : assemble(target, valid).text };
};
