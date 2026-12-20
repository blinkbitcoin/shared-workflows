// An app's step library, against the declarations of @blinkbitcoin/story-contract
// as an app installs it. scripts/self/test-installed-packages.sh typechecks it
// and requires exactly one error, on the line marked below: the declarations
// are there and say what the code takes.
import { step, tap, text } from '@blinkbitcoin/story-contract/dsl';

export default [step('I tap {string}', (label) => [tap(text(label))])];

export const wrong = tap('Continue'); // deliberate type error
