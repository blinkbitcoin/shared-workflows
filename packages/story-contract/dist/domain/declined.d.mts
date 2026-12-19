export type Declined = ReadonlyMap<string, string>;
export declare const NO_DECLINED: Declined;
/** The file's content: `{ "<pattern>": "<why it was declined>" }`; a missing file declines none. */
export declare const parseDeclined: (raw: unknown, file: string) => Declined;
