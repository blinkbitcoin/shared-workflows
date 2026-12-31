import { parseArgs } from 'node:util';
import { fail } from '../domain/errors.mjs';
import { PATTERN_ORDERS } from '../domain/proposal-batches.mjs';
import { USAGE } from './usage.mjs';
/** What propose asks the LLM for. */
export const PROPOSE_MODES = ['steps', 'classify'];
/** The phones a Jest story runs as. */
export const PHONES = ['android', 'ios'];
const OPTIONS = {
    config: { type: 'string' },
    ref: { type: 'string' },
    check: { type: 'boolean', default: false },
    'skip-unavailable': { type: 'boolean', default: false },
    strict: { type: 'boolean', default: false },
    area: { type: 'string' },
    id: { type: 'string' },
    runtime: { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
    llm: { type: 'boolean', default: false },
    provider: { type: 'string' },
    top: { type: 'string' },
    order: { type: 'string', default: 'unlock' },
    mode: { type: 'string', default: 'steps' },
    'max-cost': { type: 'string' },
    'max-requests': { type: 'string' },
    port: { type: 'string', default: '4010' },
    device: { type: 'string' },
    coverage: { type: 'boolean', default: false },
    web: { type: 'boolean', default: false },
    shots: { type: 'boolean', default: false },
    workers: { type: 'string' },
    jest: { type: 'boolean', default: false },
    phone: { type: 'string' },
    cache: { type: 'string' },
    record: { type: 'boolean', default: false },
    affected: { type: 'string' },
    smoke: { type: 'boolean', default: false },
    without: { type: 'string', multiple: true },
    shard: { type: 'string' },
    reports: { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
};
const parse = (argv) => {
    try {
        return parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: true });
    }
    catch (error) {
        return fail('usage', `${error.message}\n\n${USAGE}`);
    }
};
/** A positive number, or null when the option is not given. */
const positive = (value, option) => {
    if (value === undefined)
        return null;
    const number = Number(value);
    return number > 0 ? number : fail('usage', `--${option} takes a positive number, not "${value}"`);
};
/** A whole number from 1, or null when the option is not given. */
const whole = (value, option) => {
    const number = positive(value, option);
    return number === null || Number.isInteger(number)
        ? number
        : fail('usage', `--${option} takes a whole number, not "${value}"`);
};
/** A TCP port; 0 picks a free one. */
const portOf = (value) => {
    const port = Number(value);
    return Number.isInteger(port) && port >= 0 && port <= 65_535
        ? port
        : fail('usage', `--port takes a port number, not "${value}"`);
};
/** The option's value when it is one of the choices; a usage error otherwise. */
const oneOf = (choices, option, value) => choices.includes(value)
    ? value
    : fail('usage', `--${option} takes ${choices.join(' or ')}, not "${value}"`);
/** `2/4`, the second of four parts, or null when the option is not given. */
const shardOf = (value) => {
    if (value === undefined)
        return null;
    const [, index = 0, total = 0] = (/^(\d+)\/(\d+)$/.exec(value) ?? []).map(Number);
    return index >= 1 && index <= total
        ? { index, total }
        : fail('usage', `--shard takes a part and how many there are, as 2/4, not "${value}"`);
};
/** Commands that take one operand after their name. */
const OPERANDS = new Set(['accept']);
const operandOf = (positionals) => {
    const [command, operand, ...rest] = positionals;
    const allowed = OPERANDS.has(command ?? '') ? 1 : 0;
    if (rest.length > 0 || (operand !== undefined && allowed === 0))
        fail('usage', `one command at a time, not "${positionals.join(' ')}"\n\n${USAGE}`);
    return operand ?? null;
};
/** What a run takes, and the Jest one runs as. */
const runTakes = (values) => ({
    jest: values.jest,
    phone: values.phone === undefined ? null : oneOf(PHONES, 'phone', values.phone),
    cache: values.cache ?? null,
    record: values.record,
    affected: values.affected ?? null,
    smoke: values.smoke,
    without: values.without ?? [],
    shard: shardOf(values.shard),
    reports: values.reports ?? null,
});
export const parseCliArgs = (argv) => {
    const { values, positionals } = parse(argv);
    const target = operandOf(positionals);
    return {
        command: positionals[0] ?? null,
        config: values.config ?? null,
        ref: values.ref ?? null,
        check: values.check,
        skipUnavailable: values['skip-unavailable'],
        strict: values.strict,
        area: values.area ?? null,
        id: values.id ?? null,
        runtime: values.runtime,
        dryRun: values['dry-run'],
        help: values.help,
        llm: values.llm,
        provider: values.provider ?? null,
        top: positive(values.top, 'top'),
        order: oneOf(PATTERN_ORDERS, 'order', values.order),
        mode: oneOf(PROPOSE_MODES, 'mode', values.mode),
        maxCost: positive(values['max-cost'], 'max-cost'),
        maxRequests: positive(values['max-requests'], 'max-requests'),
        target,
        port: portOf(values.port),
        device: values.device ?? null,
        coverage: values.coverage,
        web: values.web,
        shots: values.shots,
        workers: whole(values.workers, 'workers'),
        ...runTakes(values),
    };
};
