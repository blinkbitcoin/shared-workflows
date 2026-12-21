// The generator's file and console access, rooted at the repository.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
export const nodeIo = (root, streams) => ({
    read: (file) => {
        try {
            return readFileSync(path.join(root, file), 'utf8');
        }
        catch {
            return null;
        }
    },
    write: (file, text) => writeFileSync(path.join(root, file), text),
    out: (line) => streams.out.write(`${line}\n`),
    err: (line) => streams.err.write(`${line}\n`),
});
