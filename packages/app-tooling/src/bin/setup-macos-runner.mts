#!/usr/bin/env node
// Set up, update, inspect or remove the self-hosted macOS runners on a Mac over
// ssh, from the app's laptop: the package's copy of the runner scripts
// (runner/remote-setup.sh), so the runners on the Mac are the version of this
// package the app pins. It ships runner/, lib/ and setup/ to the Mac, unpacks
// them into ~/macos-runner/<package version>, points ~/macos-runner/current at
// that, and runs runner/host-setup.sh from there in a terminal.
//
//   setup-macos-runner HOST URL [--mode M] [--runners N] [--labels L] [--name N] [--group G]
//                     [--vm-cpus N] [--vm-memory-gb N] [--yes]
//                                          set up or update the runners
//   setup-macos-runner HOST --status       show their state
//   setup-macos-runner HOST URL --remove   stop, uninstall, unregister
//
// HOST is anything ssh accepts; URL is https://github.com/<owner> for an
// organisation runner or https://github.com/<owner>/<repository> for a
// repository runner. --mode is host (runners directly on the Mac, the
// default on a new Mac) or tart (a fresh virtual machine per job); --runners
// is how many; --vm-cpus and --vm-memory-gb, tart mode only, size each
// virtual machine. It needs ssh, scp and tar, and in host mode a logged-in gh
// (tart mode needs none). To upgrade the runners,
// bump the package in the app and run it again. The rest is in the
// shared workflows' docs/runners.md, "Self-hosted macOS runner".
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isProgram } from '../lib/is-program.mts';
import { answerHelp } from '../lib/usage.mts';

export const REMOTE_SETUP = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'runner',
  'remote-setup.sh',
);

/** Command-line entry; returns the exit code. */
export function main(
  argv = process.argv.slice(2),
  {
    run = spawnSync,
    env = process.env,
    log = console.log,
  }: {
    run?: (
      command: string,
      args: string[],
      options: { stdio: 'inherit'; env: NodeJS.ProcessEnv },
    ) => { status: number | null; signal?: NodeJS.Signals | null; error?: Error };
    env?: NodeJS.ProcessEnv;
    log?: (line: string) => void;
  } = {},
): number {
  if (answerHelp(argv, import.meta.url, log)) return 0;
  const result = run('bash', [REMOTE_SETUP, ...argv], {
    stdio: 'inherit',
    // The platform said outright, never left to the script's default.
    env: { ...env, REMOTE_SETUP_COMMAND: 'setup-macos-runner', REMOTE_SETUP_PLATFORM: 'macos' },
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

if (isProgram(import.meta.url, process.argv[1])) process.exitCode = main();
