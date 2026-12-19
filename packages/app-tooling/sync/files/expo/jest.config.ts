import { createJestConfig } from '@blinkbitcoin/app-tooling/expo/jest';

// Everything generic - the projects, the ignored directories, the transforms,
// the console guard, the Expo stand-ins and the 100% thresholds - is the
// preset's. Add this app's setup files, module mapping and coverage exceptions,
// each exception with its reason.
export default createJestConfig();
