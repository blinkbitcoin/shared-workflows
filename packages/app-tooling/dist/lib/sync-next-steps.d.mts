import { type Consumer, type Contract, type Finding, type Interfaces, type Requirement } from '../bin/check-contract.mts';
/** The directory the contract's flows row wants a Maestro flow in. */
export declare const flowsDirectory: (contract: Contract) => string;
/**
 * A repository setting a called workflow depends on and cannot make itself,
 * by the workflows that need it, with the consumer guide section that says why.
 */
export declare const SETTINGS: {
    workflows: string[];
    text: string;
    guide: string;
}[];
/**
 * The release callers the guide shows and sync-tooling does not create, each
 * with the files it needs beside it; the Fastfile and Gemfile come from the
 * contract's own rows.
 */
export declare const RELEASE_FILES: {
    path: string;
    guide: string;
}[];
/**
 * The steps left to a human, in the order to take them, as lines: `mise
 * install` when this run wrote .mise.toml, the repository variables and
 * secrets the callers read or could be passed, each repository setting a
 * called workflow depends on, a Maestro flow while the flows directory is
 * empty, the release files the app lacks, then doctor and check-contract to
 * confirm. `results` is check-contract's verdict on the app as the run left it.
 */
export declare function nextSteps({ consumer, results, contract, interfaces, wroteMise, }: {
    consumer: Consumer;
    results: readonly Finding<Requirement>[];
    contract: Contract;
    interfaces: Interfaces;
    wroteMise: boolean;
}): string[];
