import { flowStem } from '../domain/flows.mjs';
import { toText } from '../domain/text.mjs';
import { jestEmitter } from './compose.mjs';
const SERIAL = '.serial.story.spec.tsx';
export const isSerialTest = (file) => file.endsWith(SERIAL);
/**
 * The test of each plan. Every scenario of a story is emitted, also when another machine runs
 * it: what the contract's lists say is of the story, and is checked against all of it.
 */
export const emittedTests = (contract, jest, outcomes) => {
    const texts = new Map(jestEmitter(contract, jest)
        .emit(outcomes.flatMap(({ plan }) => (plan === null ? [] : [plan])))
        .map(({ path, bytes }) => [path, toText(bytes)]));
    return (plan) => {
        const serial = `${flowStem(plan)}${SERIAL}`;
        const name = texts.has(serial) ? serial : `${flowStem(plan)}.story.spec.tsx`;
        return { file: `${jest.stories}/${name}`, text: texts.get(name) };
    };
};
