import { jestVerdicts } from '../adapters/jest-results.mjs';
import { fail } from '../domain/errors.mjs';
import { flowStem, variantName } from '../domain/flows.mjs';
import { toBytes, toText } from '../domain/text.mjs';
import { PHONES } from './args.mjs';
import { jestEmitter } from './compose.mjs';
/*
 * `run --jest`: the generated story tests (contract.jest), in the app's own Jest, as each
 * phone in turn. The committed tests run, refused when they are not what compile writes. The
 * stories that hold what there is one of run after the rest, one at a time. Nothing runs
 * twice: any red fails the command.
 */
export const JEST_RUN_FILE = 'run-jest.json';
const NOTHING = { status: 'red', reason: 'Jest reported nothing for this story' };
/** The committed test of each variant the run takes, checked against what compile writes. */
const committedTests = async (runtime, { contract, outcomes, every }, jest) => {
    const plans = every.flatMap(({ plan }) => (plan === null ? [] : [plan]));
    // Every scenario of a story is emitted, also when another machine runs it: what the
    // contract's lists say is of the story, and is checked against all of it.
    const emitted = new Map(jestEmitter(contract, jest)
        .emit(plans)
        .map((file) => [file.path, toText(file.bytes)]));
    const testOf = async (plan) => {
        const serial = `${flowStem(plan)}.serial.story.spec.tsx`;
        const name = emitted.has(serial) ? serial : `${flowStem(plan)}.story.spec.tsx`;
        const file = `${jest.stories}/${name}`;
        const bytes = await runtime.fs.read(file);
        return bytes !== null && toText(bytes) === emitted.get(name)
            ? file
            : fail('drift', `${file} is not what compile writes: run compile first`);
    };
    const tests = [];
    for (const outcome of outcomes)
        if (outcome.plan !== null)
            tests.push({ outcome, file: await testOf(outcome.plan) });
    return tests;
};
const isSerial = ({ file }) => file.endsWith('.serial.story.spec.tsx');
/** One Jest run, and the verdict of each file it reported on. */
const jestRun = async (runtime, { jest, config }, { phone, tests, how }) => {
    if (tests.length === 0)
        return new Map();
    const [command, ...args] = jest.command;
    const directory = await runtime.fs.makeTempDir('story-contract-jest-');
    const report = `${directory}/report.json`;
    try {
        await runtime.runner.run(command, [
            ...args,
            '--config',
            config,
            '--selectProjects',
            phone,
            ...how,
            '--json',
            '--outputFile',
            report,
            '--runTestsByPath',
            ...tests.map(({ file }) => file),
        ], { cwd: runtime.cwd, echo: true });
        const bytes = await runtime.fs.read(report);
        return bytes === null
            ? fail('runner', `Jest left no report of the ${phone} stories: see what it said above`)
            : jestVerdicts(toText(bytes), report);
    }
    finally {
        await runtime.fs.removeTempDir(directory);
    }
};
/** A phone's stories: side by side, then those that must be alone. */
const onPhone = async (runtime, running, { phone, tests }) => {
    const { workers } = running;
    const together = await jestRun(runtime, running, {
        phone,
        tests: tests.filter((test) => !isSerial(test)),
        how: workers === null ? [] : ['--maxWorkers', String(workers)],
    });
    const alone = await jestRun(runtime, running, {
        phone,
        tests: tests.filter(isSerial),
        how: ['--runInBand'],
    });
    return tests.map(({ outcome, file }) => ({
        outcome,
        phone,
        ...(together.get(file) ?? alone.get(file) ?? NOTHING),
    }));
};
const runJson = (rows, leftOut) => `${JSON.stringify({
    formatVersion: 1,
    variants: rows.map(({ outcome, phone, status, reason }) => ({
        id: variantName(outcome),
        storyId: outcome.storyId,
        scenario: outcome.scenario,
        phone,
        status,
        reason,
    })),
    leftOut,
}, null, 2)}\n`;
const total = (rows, status) => rows.filter((row) => row.status === status).length;
/** The Jest section, with the configuration a run needs. */
const setupOf = ({ contract }, { workers }) => {
    const jest = contract.jest ?? fail('config', 'run --jest needs a contract.jest section');
    const config = jest.config ?? fail('config', 'run --jest needs contract.jest.config');
    return { jest, config, workers };
};
/** What came of the run, for a person: each red, then the totals. */
const report = (rows, { logger }) => {
    for (const { outcome, phone, reason } of rows.filter(({ status }) => status === 'red'))
        logger.error(`red: ${variantName(outcome)} (${phone}): ${reason}`);
    logger.info(`${total(rows, 'green')} green, ${total(rows, 'red')} red, ${total(rows, 'skipped')} skipped`);
};
export const executeJestRun = async (args, runtime, running) => {
    const setup = setupOf(running, args);
    const file = `${running.contract.reports}/${JEST_RUN_FILE}`;
    // A run that does not get to its end leaves no report, rather than the last one's.
    await runtime.fs.remove(file);
    const tests = await committedTests(runtime, running, setup.jest);
    const rows = [];
    for (const phone of args.phone === null ? PHONES : [args.phone]) {
        runtime.logger.info(`running ${tests.length} stories in Jest, as ${phone}`);
        rows.push(...(await onPhone(runtime, setup, { phone, tests })));
    }
    report(rows, runtime);
    await runtime.fs.write(file, toBytes(runJson(rows, running.leftOut)));
    const red = total(rows, 'red');
    if (red > 0)
        fail('red', `${red} stories red (${file})`);
};
