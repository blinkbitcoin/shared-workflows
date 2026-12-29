/* What a library's stand-in, or a file of React Native's own, does with what nobody wrote. */
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { strictLibrary, unknownModule } from '../../../src/web-app/page/strict.ts';

type Members = Record<string, unknown>;
const STAND_INS = path.join(__dirname, '../../../src/web-app/phone');
/** Parts of the phone itself, which no library is asked for by. */
const PARTS = ['accessibility', 'index', 'native-modules', 'outside', 'phone', 'settings'];
const files = readdirSync(STAND_INS)
  .map((file) => path.parse(file).name)
  .filter((name) => !PARTS.includes(name));
/** Of the browser's own globals, or a class: nothing of the library's to read there. */
const isRecord = (value: unknown): value is Members =>
  typeof value === 'object' && value !== null && !('$$typeof' in value);

describe('a stand-in', () => {
  for (const name of files)
    it(`for ${name} fails by name on what it does not have`, () => {
      const library = strictLibrary(name, require(path.join(STAND_INS, name))) as Members;
      expect(() => library.noSuchPart).toThrow(`${name}.noSuchPart has no stand-in`);
      const main = library.default;
      if (isRecord(main) && name !== 'config')
        expect(() => main.noSuchPart).toThrow(/noSuchPart has no stand-in/);
    });

  it('gives what it has, and its main part the same way', () => {
    const library = strictLibrary('files', {
      __esModule: true,
      folder: '/a',
      default: { read: 1 },
    });
    const { folder, default: main, then } = library as Members;
    expect([folder, (main as Members).read, then]).toEqual(['/a', 1, undefined]);
    expect(() => (main as Members).ExternalFolder).toThrow('files.ExternalFolder');
  });

  it('leaves a component as it is: React asks it for much it need not have', () => {
    const Drawn = Object.assign({ render: 1 }, { $$typeof: Symbol.for('react.forward_ref') });
    const library = strictLibrary('views', { default: Drawn }) as { default: Members };
    expect(library.default).toBe(Drawn);
    const Plain = () => null;
    expect((strictLibrary('views', { default: Plain }) as Members).default).toBe(Plain);
    expect((strictLibrary('views', {}) as Members).default).toBeUndefined();
  });

  it('for the app’s settings has nothing for one that is not set, as on a phone', () => {
    const library = strictLibrary('react-native-config', { default: { API: 'a' } });
    const { default: settings } = library as { default: Members };
    expect([settings.API, settings.OTHER]).toEqual(['a', undefined]);
  });
});

describe('a file of React Native’s own', () => {
  const NAME = 'react-native/Libraries/Utilities/Platform';
  const file = unknownModule(NAME) as Members & (() => void) & (new () => object);
  const main = file.default as typeof file;

  it('may be asked for, by either kind of module', () => {
    expect([file.__esModule, typeof main, main.__esModule, main.default]).toEqual([
      true,
      'function',
      undefined,
      undefined,
    ]);
    expect([file.then, file[Symbol.toPrimitive as unknown as string]]).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('fails by its name when it is read, called or made one of', () => {
    const fails = `${NAME}.OS has no stand-in in the web build`;
    expect(() => file.OS).toThrow(fails);
    expect(() => main.OS).toThrow(fails);
    for (const part of [file, main]) {
      expect(() => part()).toThrow(`${NAME}() has no stand-in`);
      expect(() => new part()).toThrow(`${NAME}() has no stand-in`);
    }
  });
});
