import path from 'node:path';
import { babelChangeReader } from '../adapters/babel-change-reader.mjs';
import { affectedStories } from '../domain/affected.mjs';
import { fail } from '../domain/errors.mjs';
import { parseRecord } from '../domain/files-record.mjs';
import { variantName } from '../domain/flows.mjs';
import { textsOfTest } from '../domain/story-texts.mjs';
import { toText } from '../domain/text.mjs';
import { changesSince } from './story-changes.mjs';
import { emittedTests } from './story-tests.mjs';
const every = (why) => ({ kind: 'every', why });
const affectedBy = async (runtime, { contract, outcomes }, file) => {
    const jest = contract.jest ?? fail('config', 'run --jest needs a contract.jest section');
    const bytes = await runtime.fs.read(path.resolve(runtime.cwd, file));
    if (bytes === null)
        return every('there is no record yet of which files each story runs');
    const record = parseRecord(toText(bytes));
    if (record === null)
        return every('the record of which files each story runs cannot be read');
    const changes = await changesSince(runtime, record.commit);
    if (changes === null)
        return every(`git cannot compare with the recorded run's commit, ${record.commit.slice(0, 9)}`);
    const testOf = emittedTests(contract, jest, outcomes);
    const stories = outcomes.flatMap((outcome) => {
        if (outcome.plan === null)
            return [];
        const { file: test, text } = testOf(outcome.plan);
        return [
            {
                name: variantName(outcome),
                test: path.relative(runtime.cwd, test).split(path.sep).join('/'),
                texts: textsOfTest(text),
            },
        ];
    });
    const known = { stories, run: record.run, ignore: jest.ignore };
    return affectedStories(changes, known, babelChangeReader.read);
};
/** With `--affected`, the variants the change can affect and the smoke set; else no pick. */
export const pickedBy = async ({ affected: record }, runtime, { contract, outcomes }) => {
    if (record === null)
        return { affected: null, picked: null };
    const of = outcomes.filter(({ plan }) => plan !== null).length;
    const found = await affectedBy(runtime, { contract, outcomes }, record);
    if (found.kind === 'every') {
        runtime.logger.info(`every story runs: ${found.why}`);
        return { affected: null, picked: { of, why: found.why } };
    }
    const smoke = new Set(contract.smoke ?? []);
    const always = outcomes.filter((one) => smoke.has(one.storyId) || smoke.has(variantName(one)));
    runtime.logger.info(`${found.names.size} of ${of} stories can be affected by the change`);
    return {
        affected: new Set([...found.names, ...always.map(variantName)]),
        picked: { of, why: null },
    };
};
