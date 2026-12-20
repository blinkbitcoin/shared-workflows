// The platform versions every app of this family is built with and runs on:
// versions.json `platforms`, the one place they are edited, and the comparison
// every reader of them uses. The Expo preset (expo/platform-versions.mjs)
// applies them to an app's configuration; sync-tooling writes them into a bare
// app's native projects (sync-platform-files.mjs).
import { readFileSync } from 'node:fs';
/** versions.json `platforms`, as shipped in this package. */
export const PLATFORMS = JSON.parse(readFileSync(new URL('../../versions.json', import.meta.url), 'utf8')).platforms;
/** Whether the dotted version `have` is `want` or newer, part by part as numbers. */
export function versionAtLeast(have, want) {
    const a = String(have).split('.').map(Number);
    const b = String(want).split('.').map(Number);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const difference = (a[i] ?? 0) - (b[i] ?? 0);
        if (difference !== 0)
            return difference > 0;
    }
    return true;
}
