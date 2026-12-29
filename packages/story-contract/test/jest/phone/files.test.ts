/* react-native-fs, as the app meets it. */
import { Platform } from 'react-native';
import type { fileSystem } from '../../../src/jest/phone/files';
import { factoryReset, killApp } from '../../../src/jest/phone/phone';
import { outcome, outOfTheBox, startWith } from '../../../src/jest/phone/testing';

const android = Platform.OS === 'android';
let RNFS: typeof fileSystem;
const FOLDER = '/data/documents/notes';
const FILE = `${FOLDER}/a.txt`;

/** The library started anew, with the folder the app keeps its notes in. */
const start = async () => {
  RNFS = startWith('react-native-fs').default;
  await RNFS.mkdir(FOLDER);
};

beforeEach(async () => {
  outOfTheBox();
  await start();
});
afterAll(factoryReset);

describe('the app’s files', () => {
  it('go in folders a phone makes for the app, or the app itself: nobody makes one on the way', async () => {
    for (const folder of ['Document', 'Caches', 'Temporary'] as const)
      await RNFS.writeFile(`${RNFS[`${folder}DirectoryPath`]}/a.txt`, 'hello');
    const nowhere = `${FOLDER}/none/b.txt`;
    await expect(RNFS.writeFile(nowhere, 'hello')).rejects.toMatchObject({
      code: 'ENOENT',
      message: `ENOENT: no such file or directory, open '${nowhere}'`,
    });
    expect(await RNFS.exists(`${FOLDER}/none`)).toBe(false);
  });

  it('are named by a file address as by a path', async () => {
    await RNFS.writeFile(`file://${FILE}`, 'hello');
    expect(await RNFS.readFile(FILE)).toBe('hello');
    expect(await RNFS.exists(`file://${FILE}`)).toBe(true);
  });

  it('are there after they were written', async () => {
    expect(await RNFS.exists(FILE)).toBe(false);
    await RNFS.writeFile(FILE, 'hello');
    expect(await RNFS.exists(FILE)).toBe(true);
    expect(await RNFS.readFile(FILE)).toBe('hello');
    expect(await RNFS.readFile(FILE, 'base64')).toBe('aGVsbG8=');
  });

  it('take text given as base64 for the bytes it stands for', async () => {
    await RNFS.writeFile(FILE, 'aGVsbG8=', 'base64');
    expect(await RNFS.readFile(FILE)).toBe('hello');
  });

  it('are read in part: from a place, for a length, or to the end', async () => {
    await RNFS.writeFile(FILE, 'hello');
    expect(await RNFS.read(FILE, 2, 1)).toBe('el');
    expect(await RNFS.read(FILE)).toBe('hello');
    expect(await RNFS.read(FILE, 1, 0, 'base64')).toBe('aA==');
  });

  it('go where they are moved, once the folder is there', async () => {
    await RNFS.writeFile(FILE, 'hello');
    const to = `${RNFS.CachesDirectoryPath}/new/b.txt`;
    await expect(RNFS.moveFile(FILE, to)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await RNFS.readFile(FILE)).toBe('hello');
    await RNFS.mkdir(`${RNFS.CachesDirectoryPath}/new`);
    await RNFS.moveFile(FILE, to);
    expect(await RNFS.exists(FILE)).toBe(false);
    expect(await RNFS.readFile(to)).toBe('hello');
  });

  it(`${android ? 'are written over by one moved there, on Android' : 'are never written over by one moved there, on an iPhone'}`, async () => {
    const other = `${FOLDER}/b.txt`;
    await RNFS.writeFile(FILE, 'hello');
    await RNFS.writeFile(other, 'other');
    const moved = RNFS.moveFile(FILE, other);
    if (android) await moved;
    else await expect(moved).rejects.toThrow('an item with the same name already exists');
    expect(await RNFS.readFile(other)).toBe(android ? 'hello' : 'other');
  });

  it('are listed with what each is', async () => {
    await RNFS.writeFile(FILE, 'hello');
    await RNFS.mkdir(`${FOLDER}/inner`);
    await RNFS.writeFile(`${FOLDER}/inner/deep.txt`, 'deeper');
    const listed = await RNFS.readDir(FOLDER);
    expect(listed.map(({ name }) => name).toSorted()).toEqual(['a.txt', 'inner']);
    const [file, folder] = ['a.txt', 'inner'].map((name) =>
      listed.find((entry) => entry.name === name),
    );
    expect(file).toMatchObject({ path: FILE, size: 5 });
    expect(file?.mtime?.getTime()).toBeGreaterThan(0);
    expect([file?.isFile(), file?.isDirectory()]).toEqual([true, false]);
    expect([folder?.isFile(), folder?.isDirectory()]).toEqual([false, true]);
  });

  it('say what they are, one by one', async () => {
    await RNFS.writeFile(FILE, 'hello');
    const file = await RNFS.stat(FILE);
    expect(file).toMatchObject({ path: FILE, size: 5 });
    expect([file.isFile(), file.isDirectory()]).toEqual([true, false]);
  });

  it('are gone once deleted, a folder with all in it', async () => {
    await RNFS.writeFile(FILE, 'hello');
    await RNFS.unlink(FOLDER);
    expect(await RNFS.exists(FILE)).toBe(false);
  });

  it('outlive a start of the app, and not a clean install', async () => {
    await RNFS.writeFile(FILE, 'hello');
    killApp();
    RNFS = startWith('react-native-fs').default;
    expect(await RNFS.exists(FILE)).toBe(true);
    outOfTheBox();
    RNFS = startWith('react-native-fs').default;
    expect(await RNFS.exists(FILE)).toBe(false);
    expect(await RNFS.exists(FOLDER)).toBe(false);
    expect(await RNFS.readDir(RNFS.DocumentDirectoryPath)).toEqual([]);
  });

  it('are not touched by what a killed app left running', async () => {
    await RNFS.writeFile(FILE, 'hello');
    killApp();
    expect(await outcome(RNFS.writeFile(FILE, 'too late'))).toBe('nothing');
    expect(await startWith('react-native-fs').default.readFile(FILE)).toBe('hello');
  });
});

describe('a file that is not there', () => {
  it.each([
    ['read', () => RNFS.readFile(FILE)],
    ['deleted', () => RNFS.unlink(FILE)],
    ['looked up', () => RNFS.stat(FILE)],
    ['read in part', () => RNFS.read(FILE)],
    ['moved', () => RNFS.moveFile(FILE, `${FILE}.old`)],
    ['listed as a folder', () => RNFS.readDir(FILE)],
  ])('cannot be %s, and is named as the app names it', async (_what, call) => {
    await expect(call()).rejects.toMatchObject({
      code: 'ENOENT',
      message: `ENOENT: no such file or directory, open '${FILE}'`,
    });
  });

  it('is not what a folder is, which cannot be read', async () => {
    await expect(RNFS.readFile(FOLDER)).rejects.toMatchObject({ code: 'EISDIR' });
  });
});

it('fails by name on what is not simulated', () => {
  const library = startWith('react-native-fs');
  expect(() => library.default.downloadFile).toThrow('react-native-fs.downloadFile');
  expect(() => library.downloadFile).toThrow('react-native-fs.downloadFile');
});
