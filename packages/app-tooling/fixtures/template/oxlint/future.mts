// oxlint owns only React and Expo semantic rules; Biome owns the rest. The
// preset holds the split (see docs/quality.md); this file holds this app's paths.
import { createOxlintConfig } from '@blinkbitcoin/app-tooling/presets/oxlint';
import { defineConfig } from 'oxlint';

export default defineConfig(
  createOxlintConfig({
    ignores: ['src/graphql/generated/**', 'src/i18n/locales/**/messages.ts'],
  }),
);
