import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { checkJestVersions } from '../../../src/runtime/jest-versions.mts';
import { fakePackages } from '../../support/packages.mts';

describe('checkJestVersions', () => {
  let root = '';
  /** An app in a repository of its own, with these versions beside the usual ones. */
  const appWith = async (name: string, versions: Record<string, string | null>) => {
    const app = path.join(root, name);
    await fakePackages(app, versions);
    return app;
  };
  before(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'jest-versions-'));
  });
  after(() => rm(root, { recursive: true }));

  it('takes the oldest version of each, and any later one', async () => {
    const oldest = { jest: '30.0.0', react: '19.0.0', 'react-native': '0.88.0' };
    checkJestVersions(await appWith('oldest', oldest));
    checkJestVersions(await appWith('later', { 'react-native': '1.0.0', jest: '31.2.0' }));
    checkJestVersions(await appWith('candidate', { 'react-native': '0.88.0-rc.1' }));
  });

  it('finds a package further up, where a repository of several apps has it', async () => {
    const app = path.join(await appWith('several', {}), 'apps/one');
    await mkdir(app, { recursive: true });
    checkJestVersions(app);
  });

  it('fails with every one that is missing or too old, and says where the versions are', async () => {
    const app = await appWith('old', {
      '@testing-library/react-native': '13.3.3',
      react: '18.3.1',
      'react-native': '0.76.9',
      jest: null,
    });
    assert.throws(
      () => checkJestVersions(app),
      (error: Error) => {
        assert.equal(
          error.message,
          'stories in Jest need @testing-library/react-native 14 or later (found 13.3.3), jest 30 or later (not installed), react 19 or later (found 18.3.1), react-native 0.88 or later (found 0.76.9): see docs/jest.md',
        );
        return true;
      },
    );
  });
});
