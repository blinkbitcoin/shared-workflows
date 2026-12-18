import type { ExecFn, RunnerProvider } from '../orchestrator.d.mts';

export function createLocalProvider(options?: {
  readonly exec?: ExecFn;
  readonly shell?: string;
  readonly devices?: readonly string[];
}): RunnerProvider;
