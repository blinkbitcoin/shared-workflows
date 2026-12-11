// Conventional Commits, from the shared preset. Pull request titles are linted
// with the same configuration, since a squash merge takes the title as the
// message. Give this app a closed list of scopes as rules['scope-enum'].
export default {
  extends: ['@blinkbitcoin/app-tooling/presets/commitlint'],
};
