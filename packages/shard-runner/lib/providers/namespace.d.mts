import type { ExecFn, RunnerProvider } from '../orchestrator.d.mts';

export function createNamespaceProvider(options?: {
  readonly exec?: ExecFn;
  readonly bin?: string;
  readonly machineType?: string;
  readonly duration?: string;
  readonly purposePrefix?: string;
  readonly createArgs?: readonly string[];
}): RunnerProvider;
