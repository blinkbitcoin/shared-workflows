import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { checkNeeds, NEEDS } from '../../../src/runtime/web-app-needs.mts';

/** An app with these packages installed, and every other one in the oldest version that will do. */
const appWith = (own: Record<string, string | null> = {}) => {
  const rootDir = mkdtempSync(path.join(tmpdir(), 'web-needs-'));
  for (const [name, version] of Object.entries({ ...NEEDS, ...own })) {
    if (version === null) continue;
    const at = path.join(rootDir, 'node_modules', name);
    mkdirSync(at, { recursive: true });
    writeFileSync(path.join(at, 'package.json'), JSON.stringify({ version }));
  }
  return rootDir;
};

describe('what an app needs for its web build', () => {
  it('is there in the oldest version that will do, or in a newer one', () => {
    checkNeeds(appWith());
    checkNeeds(
      appWith({ react: '20.0.0-rc.1', 'react-native': '0.100.1', 'react-dom': '19.10.0' }),
    );
    checkNeeds(appWith({ 'react-native': '1.0.0' }));
  });

  it('is named when it is missing, all of it at once', () => {
    const rootDir = appWith({ 'react-dom': null, '@react-native/metro-config': null });
    assert.throws(() => checkNeeds(rootDir), {
      code: 'config',
      message:
        'the web build needs react-dom 19.0 or newer (not installed), ' +
        '@react-native/metro-config 0.88 or newer (not installed): docs/web-app.md',
    });
  });

  it('is named with the version there is when that is too old', () => {
    for (const version of ['0.21.4', '0.9.0'])
      assert.throws(() => checkNeeds(appWith({ 'react-native-web': version })), {
        message: `the web build needs react-native-web 0.22 or newer (${version} is installed): docs/web-app.md`,
      });
  });
});
