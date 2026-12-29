import { type StandInOptions } from './web-app-stand-ins.mts';
/** Where Metro's worker processes find the app's own transform worker: web-worker.cjs. */
export declare const WORKER_ENV = "STORY_WEB_WORKER";
type Resolution = {
    readonly type: string;
    readonly filePath?: string;
};
type Context = {
    readonly originModulePath: string;
    readonly preferNativePlatform?: boolean;
    readonly resolveRequest: (context: Context, name: string, platform: string | null) => Resolution;
};
type Section = Readonly<Record<string, unknown>>;
/** The parts of a Metro configuration this touches. */
export type AppMetroConfig = {
    readonly watchFolders?: readonly string[];
    readonly transformer?: Section;
    readonly serializer?: Section;
    readonly resolver?: Section;
};
export declare const webMetroConfig: (app: AppMetroConfig, options: StandInOptions) => {
    projectRoot: string;
    watchFolders: string[];
    transformerPath: string;
    transformer: {
        assetRegistryPath: string;
    };
    serializer: {
        getModulesRunBeforeMainModule: () => never[];
        getPolyfills: () => never[];
    };
    resolver: {
        useWatchman: boolean;
        platforms: string[];
        resolverMainFields: string[];
        unstable_conditionNames: never[];
        unstable_conditionsByPlatform: {
            web: string[];
        };
        resolveRequest: (context: Context, name: string, platform: string | null) => Resolution;
    };
};
/** Builds the app into the file given. */
export declare const buildWebApp: (app: AppMetroConfig, options: StandInOptions, bundle: string) => Promise<void>;
export {};
