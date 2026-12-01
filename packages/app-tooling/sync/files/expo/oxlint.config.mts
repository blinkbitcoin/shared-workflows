// The React, React Compiler and Expo rules, from the shared preset. Biome
// lints the rest. Pass this app's own ignores, generated code say, as
// createOxlintConfig({ ignores: [...] }).
import { createOxlintConfig } from '@blinkbitcoin/app-tooling/presets/oxlint';
import { defineConfig } from 'oxlint';

export default defineConfig(createOxlintConfig());
