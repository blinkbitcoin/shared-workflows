import { StoryContractError } from '../../domain/errors.mts';

/*
 * How long a page may take to answer. Playwright gives most of what it asks of a page as long
 * as it takes, so a page in an endless loop would hold up every story of the run.
 */

/** The same time Playwright itself gives a page to open, or to have its picture taken. */
export const ANSWER_MS = 30_000;

export const unanswered = (ms: number): StoryContractError =>
  new StoryContractError('runner', `the page has not answered for ${ms / 1000} seconds`);

/** What the call answers, or a failure by name when it has not answered in time. */
export const within = async <Answer,>(
  ms: number,
  call: () => Promise<Answer>,
  late: () => void = () => {},
): Promise<Answer> => {
  const { promise, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    late();
    reject(unanswered(ms));
  }, ms);
  try {
    return await Promise.race([call(), promise]);
  } finally {
    clearTimeout(timer);
  }
};
