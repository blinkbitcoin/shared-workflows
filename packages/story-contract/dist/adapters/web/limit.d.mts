import { StoryContractError } from '../../domain/errors.mts';
/** The same time Playwright itself gives a page to open, or to have its picture taken. */
export declare const ANSWER_MS = 30000;
export declare const unanswered: (ms: number) => StoryContractError;
/** What the call answers, or a failure by name when it has not answered in time. */
export declare const within: <Answer>(ms: number, call: () => Promise<Answer>, late?: () => void) => Promise<Answer>;
