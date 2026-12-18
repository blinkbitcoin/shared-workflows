import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Default process executor wrapping `child_process.execFile`. */
export const defaultExec = async (cmd, args, options = {}) => {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
      ...options,
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return {
      code: typeof err.code === 'number' ? err.code : 1,
      stdout: err.stdout || '',
      stderr: err.stderr || err.message,
    };
  }
};

/**
 * Registry of pluggable runner providers (`namespace`, `local`, or any custom adapter).
 * Every provider implements `{ name, provision(spec), run(instance, shard, command), destroy(instance) }`.
 */
export const createProviderRegistry = (providers = []) => {
  const map = new Map();
  for (const provider of providers) {
    map.set(provider.name, provider);
  }
  return {
    register(provider) {
      map.set(provider.name, provider);
    },
    get(name) {
      const provider = map.get(name);
      if (!provider) {
        const known = [...map.keys()].sort().join(', ');
        throw new Error(`Unknown runner provider "${name}". Available: ${known || '(none)'}`);
      }
      return provider;
    },
    list() {
      return [...map.keys()].sort();
    },
  };
};
