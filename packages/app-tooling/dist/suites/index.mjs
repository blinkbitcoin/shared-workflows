// The app suites test-app runs: shared tests that read an app's own files and
// run this family's code against them. check-contract asks whether what the
// workflows need is there; a suite asks whether it works.
//
// A suite is a node:test file beside this one, read from APP_ROOT. Its file is
// `<name>.suite`, not `.test`: the package's own test run takes every test
// file, and a suite run there would have no app. Its extension is this file's:
// TypeScript in src/, JavaScript in the built dist/. Each is proved able to
// fail by the fixture apps under test/fixtures/apps/<name>/ (suites.test.mts).
//
// `stacks` is the native stacks it applies to; `needs` the files, relative to
// the app root, without which it has nothing to test. A suite that does not
// apply is skipped, and the reason is printed.
import path from 'node:path';
const EXTENSION = path.extname(import.meta.filename);
export const SUITES = {
    fingerprint: {
        file: `fingerprint.suite${EXTENSION}`,
        stacks: ['expo'],
        needs: ['fingerprint.config.js'],
    },
    'store-notes': {
        file: `store-notes.suite${EXTENSION}`,
        stacks: ['expo', 'bare'],
        needs: ['store-notes.prompt.md'],
    },
};
