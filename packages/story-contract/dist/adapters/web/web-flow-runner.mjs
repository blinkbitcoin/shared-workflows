import path from 'node:path';
import { StoryContractError } from '../../domain/errors.mjs';
import { toBytes, toText } from '../../domain/text.mjs';
import { screenTexts } from '../../domain/web-screen.mjs';
import { runMaestroFlow } from './maestro-flow.mjs';
import { webActions } from './web-actions.mjs';
import { WebDriver } from './web-driver.mjs';
const CHECKS = new Set([
    'expectVisible',
    'expectNotVisible',
    'expectBelow',
    'expectEnabled',
    'expectSwitch',
]);
const INFRASTRUCTURE = /has been closed|crashed|ERR_CONNECTION|ECONNREFUSED|fetch failed|the app’s page answered/;
/**
 * Whether the browser or the page's server failed, not the story. What this package says itself
 * never counts: it quotes the screen, which may read "crashed", and would be played again.
 */
const isInfrastructure = (error) => !(error instanceof StoryContractError) && INFRASTRUCTURE.test(error.message);
/** Whether the story moves on from the screen it has just checked. */
const checkedLast = (actions, index) => CHECKS.has(actions[index].kind) && !CHECKS.has(actions[index + 1]?.kind ?? 'launch');
const describeAction = ({ kind, ...fields }) => `${kind} ${JSON.stringify(fields)}`;
const fixtureOf = (options, driver) => {
    const output = {};
    const ask = async (name, params) => {
        output[name] = await options.ask(name, params);
    };
    return async (name, params) => {
        await ask(name, params);
        const flow = options.fixtureFlows[name];
        if (flow !== undefined)
            await runMaestroFlow(flow, { driver, fs: options.fs, output, ask });
    };
};
const keepShot = async (options, { name, driver }, index) => {
    await driver.settle();
    const file = `${options.shots}/${name}/${String(index).padStart(2, '0')}.png`;
    await options.fs.write(file, await driver.phone.picture());
};
const play = async (options, playing) => {
    const { plan, driver } = playing;
    const fixture = fixtureOf(options, driver);
    const run = webActions({ driver, selectors: options.selectors, fixture });
    for (const [index, action] of plan.actions.entries()) {
        try {
            await run(action);
            if (options.shots !== null && checkedLast(plan.actions, index))
                await keepShot(options, playing, index + 1);
        }
        catch (error) {
            const step = `step ${index + 1} of ${plan.actions.length}, ${describeAction(action)}`;
            throw new Error(`${error.message} (${step})`, { cause: error });
        }
    }
};
/** Keeps what is left on the phone; a page too broken to read keeps its log alone. */
const keepArtifacts = async (options, { name, driver }) => {
    const to = `${options.artifacts}/${name}`;
    const { phone } = driver;
    await options.fs.write(`${to}/console.log`, toBytes(`${phone.log().join('\n')}\n`));
    try {
        const texts = screenTexts(await phone.screen()).join('\n');
        await options.fs.write(`${to}/screen.txt`, toBytes(`${texts}\n`));
        await options.fs.write(`${to}/screen.png`, await phone.picture());
    }
    catch {
        // The page is gone: its log is all there is.
    }
    return to;
};
const verdictOf = async (options, playing) => {
    const { driver } = playing;
    const red = await play(options, playing).then(() => null, (error) => error);
    const artifacts = red === null ? undefined : await keepArtifacts(options, playing);
    for (const address of driver.phone.refused())
        options.refused.add(address);
    await driver.phone.close();
    const verdict = {
        passed: red === null,
        message: red === null ? '' : red.message,
        infrastructure: red !== null && isInfrastructure(red.cause),
        warnings: driver.warnings(),
    };
    return artifacts === undefined ? verdict : { ...verdict, artifacts };
};
/** Whether the action asks for something only one flow can hold at a time. */
const takesTheOne = (exclusive) => (action) => action.kind === 'runFixture' &&
    exclusive.some(({ fixture, param, unless }) => action.name === fixture &&
        param in action.params &&
        !Object.entries(unless).some(([name, value]) => action.params[name] === value));
const planOf = async ({ fs }, { file }) => JSON.parse(toText((await fs.read(path.resolve(file)))));
/** Plays the flows, so many at once; each takes the next one waiting when it is done. */
const playAll = async (waiting, workers, one) => {
    const work = async () => {
        for (let flow = waiting.shift(); flow !== undefined; flow = waiting.shift())
            await one(flow);
    };
    await Promise.all(Array.from({ length: workers }, work));
};
export const webFlowRunner = (options) => ({
    run: async (flows) => {
        const waiting = await Promise.all(flows.map(async (flow) => ({ name: flow.name, plan: await planOf(options, flow) })));
        const alone = ({ plan }) => plan.actions.some(takesTheOne(options.exclusive));
        const shop = await options.shop();
        const verdicts = new Map();
        const one = async ({ name, plan }) => {
            const driver = new WebDriver(shop.phone());
            verdicts.set(name, await verdictOf(options, { name, plan, driver }));
        };
        try {
            await playAll(waiting.filter((flow) => !alone(flow)), options.workers, one);
            await playAll(waiting.filter(alone), 1, one);
            return verdicts;
        }
        finally {
            await shop.close();
        }
    },
});
