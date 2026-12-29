#!/usr/bin/env node
// Set up, update, inspect or remove the self-hosted Linux runners on a Linux
// machine over ssh, from the app's laptop: the package's copy of the runner
// scripts (runner/remote-setup.sh), so the runners on the machine are the
// version of this package the app pins. It ships runner/, lib/ and setup/ to
// the machine, unpacks them into ~/linux-runner/<package version>, points
// ~/linux-runner/current at that, and runs runner/host-setup.sh from there in
// a terminal.
//
//   setup-linux-runner HOST URL [--mode host] [--runners N] [--labels L] [--name N] [--group G]
//                      [--no-android-e2e] [--yes]
//                                          set up or update the runners
//   setup-linux-runner HOST --status       show their state
//   setup-linux-runner HOST URL --remove   stop, uninstall, unregister
//
// HOST is anything ssh accepts; URL is https://github.com/<owner> for an
// organisation runner or https://github.com/<owner>/<repository> for a
// repository runner. Only --mode host is offered on Linux (the runners run
// directly on the machine); --runners is how many. It needs ssh, scp and tar,
// and a logged-in gh. The machine must be x86_64 Ubuntu with KVM for Android
// E2E; --no-android-e2e is the deliberate way past that check, for a machine
// that runs no Android E2E. To upgrade the runners,
// bump the package in the app and run it again. The rest is in the shared
// workflows' docs/runners.md.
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
    env: { ...env, REMOTE_SETUP_COMMAND: 'setup-linux-runner', REMOTE_SETUP_PLATFORM: 'linux' },
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

if (isProgram(import.meta.url, process.argv[1])) process.exitCode = main();
