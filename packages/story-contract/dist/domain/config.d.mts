export type SourceConfig = {
    readonly repo: string;
    readonly path: string;
    readonly ref: string;
    /** Top-level Markdown files of the source that are pages, not areas of stories. */
    readonly pages?: readonly string[];
};
/** A consumer's configuration, as its config module exports it (paths still relative). */
export type ImportConfig = {
    readonly source: SourceConfig;
    readonly outputDir: string;
    readonly shotsLimitBytes: number;
};
export declare const DEFAULT_SHOTS_LIMIT_BYTES = 30000000;
export type ConfigFields = Readonly<Record<string, unknown>>;
export declare const configRecord: (value: unknown, where: string) => ConfigFields;
export declare const configText: (fields: ConfigFields, key: string, fallback?: string) => string;
export declare const parseImportConfig: (raw: unknown) => ImportConfig;
