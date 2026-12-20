// An app file as an app of the family writes one, against the declarations of
// @blinkbitcoin/app-tooling as an app installs it. scripts/self/test-installed-packages.sh
// typechecks it and requires exactly one error, on the line marked below: the
// declarations are there and say what the code takes.
import type { JestPresetOptions } from '@blinkbitcoin/app-tooling/expo/jest';
import { withPlatformVersions } from '@blinkbitcoin/app-tooling/expo/platform-versions';
import { resolvePorts } from '@blinkbitcoin/app-tooling/ports';
import { createOxlintConfig, type OxlintPresetConfig } from '@blinkbitcoin/app-tooling/presets/oxlint';

export const oxlint: OxlintPresetConfig = createOxlintConfig({ stack: 'bare', ignores: ['src/generated/**'], a11y: { ignore: '^Icon' } });
export const metroPort: number = resolvePorts({}).metro;
export const expo = withPlatformVersions({ name: 'app', slug: 'app' });
export const jest: JestPresetOptions = {};

export const wrong = createOxlintConfig({ stack: 'android' }); // deliberate type error
