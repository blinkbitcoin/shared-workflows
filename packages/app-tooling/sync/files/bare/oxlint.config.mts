// The React and React Compiler rules, from the shared preset, without Expo's.
// Biome lints the rest. Pass this app's own ignores, generated code say, as
// createOxlintConfig({ stack: 'bare', ignores: [...] }).
import { createOxlintConfig } from '@blinkbitcoin/app-tooling/presets/oxlint';
import { defineConfig } from 'oxlint';

export default defineConfig(createOxlintConfig({ stack: 'bare' }));
