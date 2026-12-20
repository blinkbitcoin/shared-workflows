import type { ImportResult } from '../app/import-stories.mts';
import type { VerifyResult } from '../app/verify-stories.mts';
import type { Logger } from '../ports/logger.mts';
export declare const reportImport: (result: ImportResult, logger: Logger) => void;
export declare const reportVerify: (result: VerifyResult, outputDir: string, logger: Logger) => void;
