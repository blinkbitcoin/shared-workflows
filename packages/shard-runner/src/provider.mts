import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Shard } from './sharding.mts';

export type ExecResult = {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
};

export type ExecOptions = {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
};

export type ExecFn = (
  cmd: string,
  args: readonly string[],
  options?: ExecOptions,
) => Promise<ExecResult>;

export type RunnerInstance = {
  readonly id: string;
  readonly provider: string;
  readonly meta: Readonly<Record<string, unknown>>;
};

/** What a provider is asked for; a provider of machines may read the last two. */
export type ProvisionSpec = {
  readonly shardId: string;
  readonly index: number;
  readonly machineType?: string;
  readonly duration?: string;
};

export type ShardResult = {
  readonly shardId: string;
  readonly instanceId: string | null;
  readonly passed: boolean;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

export type RunnerProvider = {
  readonly name: string;
  provision(spec: ProvisionSpec): Promise<RunnerInstance>;
  run(instance: RunnerInstance, shard: Shard, command: string): Promise<ShardResult>;
  destroy(instance: RunnerInstance): Promise<void>;
};

export type ProviderRegistry = {
  register(provider: RunnerProvider): void;
  /** The provider of that name; throws, naming the known ones, when there is none. */
  get(name: string): RunnerProvider;
  list(): string[];
};

const execFileAsync = promisify(execFile);

/** What `execFile` rejects with: an exit code, or an error's name when the command never ran. */
type ExecFailure = Error & {
  readonly code?: number | string | null;
  readonly stdout?: string;
  readonly stderr?: string;
};

/** Default process executor wrapping `child_process.execFile`. */
export const defaultExec: ExecFn = async (cmd, args, options = {}) => {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      maxBuffer: 20 * 1024 * 1024,
      ...options,
      encoding: 'utf8',
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const { code, stdout, stderr, message } = error as ExecFailure;
    return {
      code: typeof code === 'number' ? code : 1,
      stdout: stdout || '',
      stderr: stderr || message,
    };
  }
};

/** What a shard's command came to, as every provider reports it. */
export const shardResult = (
  instance: RunnerInstance,
  shard: Shard,
  { code, stdout, stderr }: ExecResult,
): ShardResult => ({
  shardId: shard.id,
  instanceId: instance.id,
  passed: code === 0,
  exitCode: code,
  stdout,
  stderr,
});

/**
 * Registry of pluggable runner providers (`namespace`, `local`, or any custom adapter).
 * Every provider implements `{ name, provision(spec), run(instance, shard, command), destroy(instance) }`.
 */
export const createProviderRegistry = (
  providers: readonly RunnerProvider[] = [],
): ProviderRegistry => {
  const byName = new Map(providers.map((provider) => [provider.name, provider]));
  const names = () => [...byName.keys()].toSorted();
  return {
    register(provider) {
      byName.set(provider.name, provider);
    },
    get(name) {
      const provider = byName.get(name);
      if (!provider) {
        throw new Error(
          `Unknown runner provider "${name}". Available: ${names().join(', ') || '(none)'}`,
        );
      }
      return provider;
    },
    list: names,
  };
};
