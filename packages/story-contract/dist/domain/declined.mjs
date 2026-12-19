import { fail } from './errors.mjs';
export const NO_DECLINED = new Map();
/** The file's content: `{ "<pattern>": "<why it was declined>" }`; a missing file declines none. */
export const parseDeclined = (raw, file) => {
    if (raw === null)
        return NO_DECLINED;
    if (typeof raw !== 'object' || Array.isArray(raw))
        return fail('config', `${file} must map each declined pattern to why`);
    return new Map(Object.entries(raw).map(([pattern, why]) => typeof why === 'string' && why !== ''
        ? [pattern, why]
        : fail('config', `${file}: "${pattern}" needs the reason it was declined`)));
};
