import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** What an app that runs stories in Jest has installed, as its node_modules says. */
const INSTALLED: Readonly<Record<string, string | null>> = {
  '@testing-library/react-native': '14.1.1',
  jest: '30.5.2',
  react: '19.3.1',
  'react-native': '0.88.2',
};

/** Puts the packages in a directory's node_modules by name and version; null leaves one out. */
export const fakePackages = async (
  directory: string,
  versions: Readonly<Record<string, string | null>> = {},
): Promise<void> => {
  for (const [name, version] of Object.entries({ ...INSTALLED, ...versions })) {
    if (version === null) continue;
    const folder = path.join(directory, 'node_modules', name);
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, 'package.json'), JSON.stringify({ name, version }));
  }
};
