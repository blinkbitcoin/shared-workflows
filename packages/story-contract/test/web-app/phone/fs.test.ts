import assert from 'node:assert/strict';
import files from '../../../src/web-app/phone/fs.ts';

const FOLDER = '/data/documents/notes';
const FILE = `${FOLDER}/a.txt`;

beforeEach(async () => {
  localStorage.clear();
  await files.mkdir(FOLDER);
});

describe('the app’s files', () => {
  it('are there after they were written, as text or as the bytes it stands for', async () => {
    assert.equal(await files.exists(FILE), false);
    await files.writeFile(FILE, 'hello');
    assert.equal(await files.exists(FILE), true);
    assert.equal(await files.readFile(FILE, 'base64'), 'aGVsbG8=');
    await files.writeFile(FILE, 'aGVsbG8=', 'base64');
    assert.equal(await files.readFile(FILE), 'hello');
  });

  it('are read in part: from a place, for a length, or to the end', async () => {
    await files.writeFile(FILE, 'hello');
    assert.equal(await files.read(FILE, 2, 1), 'el');
    assert.equal(await files.read(FILE), 'hello');
  });

  it('grow, and go where they are moved', async () => {
    await files.appendFile(FILE, 'he');
    await files.appendFile(FILE, 'llo');
    await files.moveFile(FILE, '/data/caches/b.txt');
    assert.equal(await files.exists(FILE), false);
    assert.equal(await files.readFile('/data/caches/b.txt'), 'hello');
  });

  it('say what they are, and are gone once their folder is deleted', async () => {
    await files.writeFile(FILE, 'hello');
    const [file] = await files.readDir(FOLDER);
    assert.deepEqual(
      [file?.name, file?.size, file?.isFile(), file?.isDirectory()],
      ['a.txt', 5, true, false],
    );
    const folder = await files.stat(FOLDER);
    assert.deepEqual([folder.size, folder.isFile(), folder.isDirectory()], [0, false, true]);
    await files.unlink(FOLDER);
    assert.equal(await files.exists(FILE), false);
  });

  it('go to another folder with what is in it', async () => {
    await files.mkdir(`${FOLDER}/old`);
    await files.writeFile(`${FOLDER}/old/a.txt`, 'hello');
    await files.moveFile(FOLDER, '/data/caches/kept');
    assert.equal(await files.exists(FOLDER), false);
    assert.equal(await files.readFile('/data/caches/kept/old/a.txt'), 'hello');
  });

  it('are in folders, which are there when they are made and list what is right in them', async () => {
    assert.equal(await files.exists('/data/documents'), true);
    await files.mkdir('/data/documents/logs/deep/');
    await files.mkdir('/data/documents/logs/deep');
    assert.equal(await files.exists('/data/documents/logs'), true);
    await files.writeFile('/data/documents/top.txt', 'a');
    await files.writeFile('/data/documents/logs/deep/b.txt', 'b');
    const list = async (folder: string) =>
      (await files.readDir(folder)).map((entry) => [entry.name, entry.path, entry.isDirectory()]);
    assert.deepEqual(await list('/data/documents/'), [
      ['logs', '/data/documents/logs', true],
      ['notes', FOLDER, true],
      ['top.txt', '/data/documents/top.txt', false],
    ]);
    assert.deepEqual(await list(FOLDER), []);
  });

  it('are not made in a folder that is not there, nor taken for one', async () => {
    const lost = '/data/documents/none/a.txt';
    await assert.rejects(files.writeFile(lost, 'a'), { code: 'ENOENT' });
    await assert.rejects(files.appendFile(lost, 'a'), { code: 'ENOENT' });
    await files.writeFile(FILE, 'a');
    await assert.rejects(files.moveFile(FILE, lost), { code: 'ENOENT' });
    assert.equal(await files.readFile(FILE), 'a');
    await assert.rejects(files.readDir('/data/documents/none'), { code: 'ENOENT' });
    await assert.rejects(files.readDir(FILE), { code: 'ENOTDIR' });
    await assert.rejects(files.mkdir(`${FILE}/b`), { code: 'ENOTDIR' });
    await assert.rejects(files.readFile(FOLDER), { code: 'EISDIR' });
    await assert.rejects(files.writeFile(FOLDER, 'a'), { code: 'EISDIR' });
  });

  it('cannot be read, deleted or looked up when they are not there', async () => {
    for (const call of [files.readFile, files.unlink, files.stat])
      await assert.rejects(call(FILE), { code: 'ENOENT' });
    await assert.rejects(files.moveFile(FILE, '/data/caches/a.txt'), { code: 'ENOENT' });
  });
});
