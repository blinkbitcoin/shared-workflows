import { fail } from '../domain/errors.mts';
import type { CliArgs } from './args.mts';

/*
 * Which of `run`'s options go together: some are for a run in a browser, in Jest or on a
 * device alone, and some for runtime mode.
 */

type Rule = readonly [broken: (args: CliArgs) => boolean, message: string];

const onDevice = ({ device, coverage }: CliArgs): boolean => device !== null || coverage;

const RULES: readonly Rule[] = [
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

export const assertRunOptions = (args: CliArgs): void => {
  const rule = RULES.find(([broken]) => broken(args));
  if (rule !== undefined) fail('usage', rule[1]);
};
