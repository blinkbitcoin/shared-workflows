/** Information to `out`; warnings and errors to `err`, marked so they stand out in CI logs. */
export const streamLogger = (out, err) => ({
    info: (message) => out.write(`${message}\n`),
    warn: (message) => err.write(`warning: ${message}\n`),
    error: (message) => err.write(`error: ${message}\n`),
});
