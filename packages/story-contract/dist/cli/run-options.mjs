import { fail } from '../domain/errors.mjs';
const onDevice = ({ device, coverage }) => device !== null || coverage;
const RULES = [
    [({ dryRun, runtime }) => dryRun && !runtime, '--dry-run is for run --runtime'],
    [
        ({ llm, runtime }) => llm && !runtime,
        'the committed flows never ask the LLM: --llm needs --runtime',
    ],
    [({ web, jest }) => web && jest, 'one at a time: --web or --jest'],
    [({ web, shots }) => shots && !web, '--shots is for run --web'],
    [
        ({ web, jest, workers }) => workers !== null && !web && !jest,
        '--workers is for run --web and run --jest',
    ],
    [
        ({ jest, record, affected }) => (record || affected !== null) && !jest,
        '--record and --affected are for run --jest',
    ],
    [({ record, affected }) => record && affected !== null, 'one at a time: --record or --affected'],
    [({ jest, phone }) => phone !== null && !jest, '--phone is for run --jest'],
    [({ jest, cache }) => cache !== null && !jest, '--cache is for run --jest'],
    [
        (args) => args.web && (args.dryRun || onDevice(args)),
        '--dry-run, --device and --coverage are not for run --web',
    ],
    [
        (args) => args.jest && (args.runtime || onDevice(args)),
        '--runtime, --device and --coverage are not for run --jest',
    ],
];
export const assertRunOptions = (args) => {
    const rule = RULES.find(([broken]) => broken(args));
    if (rule !== undefined)
        fail('usage', rule[1]);
};
