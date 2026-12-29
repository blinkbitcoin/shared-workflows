import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
/** Default process executor wrapping `child_process.execFile`. */
export const defaultExec = async (cmd, args, options = {}) => {
    try {
        const { stdout, stderr } = await execFileAsync(cmd, args, {
            maxBuffer: 20 * 1024 * 1024,
            ...options,
            encoding: 'utf8',
        });
        return { code: 0, stdout, stderr };
    }
    catch (error) {
        const { code, stdout, stderr, message } = error;
        return {
            code: typeof code === 'number' ? code : 1,
            stdout: stdout || '',
            stderr: stderr || message,
        };
    }
};
/** What a shard's command came to, as every provider reports it. */
export const shardResult = (instance, shard, { code, stdout, stderr }) => ({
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
export const createProviderRegistry = (providers = []) => {
    const byName = new Map(providers.map((provider) => [provider.name, provider]));
    const names = () => [...byName.keys()].toSorted();
    return {
        register(provider) {
            byName.set(provider.name, provider);
        },
        get(name) {
            const provider = byName.get(name);
            if (!provider) {
                throw new Error(`Unknown runner provider "${name}". Available: ${names().join(', ') || '(none)'}`);
            }
            return provider;
        },
        list: names,
    };
};
