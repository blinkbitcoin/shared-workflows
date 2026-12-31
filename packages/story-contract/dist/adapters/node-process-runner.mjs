import { spawn } from 'node:child_process';
/** The exit code a shell gives a program it cannot start. */
const NOT_STARTED = 127;
const collect = (stream) => {
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    return () => Buffer.concat(chunks).toString('utf8');
};
const runProcess = (command, args, options = {}) => new Promise((resolve) => {
    const env = { ...process.env, ...options.env };
    const stdin = options.input === undefined ? 'ignore' : 'pipe';
    const child = spawn(command, args, { stdio: [stdin, 'pipe', 'pipe'], env, cwd: options.cwd });
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(options.input);
    const stdout = collect(child.stdout);
    const stderr = collect(child.stderr);
    if (options.echo) {
        child.stdout?.pipe(process.stdout, { end: false });
        child.stderr?.pipe(process.stderr, { end: false });
    }
    child.on('error', (error) => resolve({ code: NOT_STARTED, stdout: '', stderr: error.message }));
    child.on('close', (code) => resolve({ code: code ?? 1, stdout: stdout(), stderr: stderr() }));
});
export const nodeProcessRunner = () => ({ run: runProcess });
