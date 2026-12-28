/* What an app imports from story-contract/jest. */
import * as library from '../../src/jest';

it('is what an app’s story module and its own stand-ins are made with', () => {
  expect(Object.keys(library).toSorted()).toEqual([
    'Driver',
    'START_MS',
    'addNativeModules',
    'breakNetwork',
    'diskPath',
    'networkQuiet',
    'never',
    'phone',
    'processOf',
    'storiesOf',
    'strict',
  ]);
});
