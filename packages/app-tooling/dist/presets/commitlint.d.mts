/** A commitlint configuration, as far as this base writes it. */
export type CommitlintConfig = {
    extends: string[];
    rules: Record<string, [number, ...unknown[]]>;
};
declare const config: CommitlintConfig;
export default config;
