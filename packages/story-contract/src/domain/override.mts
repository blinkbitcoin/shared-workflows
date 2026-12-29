import { fail } from './errors.mts';
import { ACTION_FIELDS, type Action, type ActionKind, isSelector, SELECTOR_SHAPE } from './ir.mts';
import { type Requirement, requirementKind } from './requirements.mts';

/**
 * A reviewed plan for a scenario the step library cannot resolve, written by a person (or
 * proposed by the LLM resolver and reviewed). It is pinned to the scenario's content hash:
 * once the scenario changes upstream, the override is stale and compiling fails until
 * someone reviews it again.
 *
 *   # overrides/send-001--pay-an-invoice.yaml
 *   hash: sha256:…                      # the scenario's hash in index.json
 *   requires: [physical-device:camera]  # optional
 *   actions:
 *     - { kind: launch, clearState: true }
 *     - { kind: tap, target: { kind: text, value: Send } }
 *     - { kind: tap, target: { kind: testId, value: pin-key-1 } }  # by the element's own id
 */
export type Override = {
  /** The file name, `<story id>--<scenario slug>.yaml`. */
  readonly file: string;
  readonly hash: string;
  readonly actions: readonly Action[];
  readonly requirements: readonly Requirement[];
};

type Fields = Readonly<Record<string, unknown>>;

const invalid = (file: string, why: string): never => fail('invalid-override', `${file}: ${why}`);

const isRecord = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const listOf = (file: string, value: unknown, key: string): readonly unknown[] => {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : invalid(file, `${key} must be a list`);
};

/** The fields that name the element an action acts on, in whichever action has them. */
const SELECTOR_FIELDS: ReadonlySet<string> = new Set(['target', 'anchor', 'until', 'from']);

/**
 * The ones that may be null, for no element: typing into the focused field, a scroll down
 * once, a swipe across the screen.
 */
const NO_ELEMENT: ReadonlySet<string> = new Set(['type.target', 'scroll.until', 'swipe.from']);

/** The first field that should name an element and does not, with what it may be; or null. */
const notSelector = (action: Fields, fields: readonly string[]): string | null => {
  for (const field of fields.filter((name) => SELECTOR_FIELDS.has(name))) {
    const optional = NO_ELEMENT.has(`${action.kind}.${field}`);
    if (isSelector(action[field]) || (optional && action[field] === null)) continue;
    return `${field} must be ${optional ? 'null or ' : ''}a selector, ${SELECTOR_SHAPE}`;
  }
  return null;
};

const toAction = (file: string, value: unknown, where: string): Action => {
  if (!isRecord(value)) return invalid(file, `${where} must be a mapping`);
  const fields = ACTION_FIELDS[value.kind as ActionKind] as readonly string[] | undefined;
  if (fields === undefined) return invalid(file, `${where} has an unknown kind "${value.kind}"`);
  const missing = fields.filter((field) => !(field in value));
  if (missing.length > 0)
    return invalid(file, `${where} (${value.kind}) needs ${missing.join(', ')}`);
  const wrong = notSelector(value, fields);
  if (wrong !== null) return invalid(file, `${where} (${value.kind}): ${wrong}`);
  // What a switch asks for after its tap is actions too, held to the same rules.
  if (value.kind === 'setSwitch')
    listOf(file, value.after, `${where} (setSwitch): after`).forEach((item, index) => {
      toAction(file, item, `${where}, after ${index + 1}`);
    });
  return value as Action;
};

/** A list of IR actions as an override (or a proposal) spells them; `where` names it in errors. */
export const parseActions = (where: string, raw: unknown): Action[] =>
  listOf(where, raw, 'actions').map((value, index) =>
    toAction(where, value, `action ${index + 1}`),
  );

export const parseOverride = (file: string, raw: unknown): Override => {
  if (!isRecord(raw)) return invalid(file, 'expected a mapping');
  const { hash } = raw;
  if (typeof hash !== 'string' || !hash.startsWith('sha256:'))
    return invalid(file, 'needs the scenario hash it was reviewed against (hash: sha256:…)');
  const actions = parseActions(file, raw.actions);
  if (actions.length === 0) return invalid(file, 'needs at least one action');
  const requirements = listOf(file, raw.requires, 'requires').map((kind) => ({
    kind: requirementKind(kind, file),
    reason: `override ${file}`,
  }));
  return { file, hash, actions, requirements };
};
