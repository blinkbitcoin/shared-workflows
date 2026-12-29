/** One app suite: its file beside this one, and what it applies to. */
export interface SuiteDefinition {
    file: string;
    stacks: string[];
    needs: string[];
}
export declare const SUITES: Record<'fingerprint' | 'store-notes', SuiteDefinition>;
