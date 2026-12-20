export declare const PLATFORM_NAMES: {
    ios: string;
    android: string;
};
/** app.json's expo.platforms, or null when it names none (Expo's default, both) or cannot be read. */
export declare function expoPlatforms(root: any, read: any): any[] | null;
/**
 * Whether the repository's test-e2e.yml caller runs `target`'s suite: its
 * literal input, else the workflow's default. An expression, or a `with:` the
 * reader could not parse, may turn it on, so it counts.
 */
export declare function e2eRuns(inputs: any, target: any): any;
/**
 * `{ ios, android, app }`, each `{ level, reason }`, for `consumer` (what
 * check-contract's readConsumer returns) on a machine of `platform`. A null
 * consumer is a repository that could not be read: everything is required,
 * as nothing says otherwise.
 */
export declare function platformScope(consumer: any, { platform, exists, read }: {
    exists: any;
    platform?: NodeJS.Platform | undefined;
    read: any;
}): {
    ios: {
        level: string;
        reason: string;
    };
    android: {
        level: string;
        reason: string;
    };
    app: {
        level: string;
        reason: string;
    };
} | {
    app: any;
};
