import { parseAllDocuments } from 'yaml';
import { fail } from '../../domain/errors.mts';

/*
 * A Maestro flow file as Maestro reads one, so that a file a phone's run refuses is refused
 * here as well: a header that names the app, then a list with one command to an item.
 */

export type Fields = Readonly<Record<string, unknown>>;

/** A command by its name, with what it is told; null for one that is its name alone. */
export type NamedCommand = readonly [name: string, value: unknown];

export const unknown = (what: string): never =>
  fail('unsupported', `no Maestro ${what} in a browser yet`);

export const fieldsOf = (value: unknown): Fields =>
  typeof value === 'object' && value !== null ? (value as Fields) : {};

/** The value's fields, all of them known. */
export const known = (what: string, value: unknown, names: readonly string[]): Fields => {
  const fields = fieldsOf(value);
  for (const name of Object.keys(fields))
    if (!names.includes(name)) unknown(`${what} field "${name}"`);
  return fields;
};

/** What a header may say: which app, and what changes nothing of how the flow runs. */
const HEADER = ['appId', 'name', 'tags', 'properties', 'jsEngine', 'androidWebViewHierarchy'];

/** The commands of a flow file, by name. */
export const readFlow = (file: string, text: string): readonly unknown[] => {
  const documents = parseAllDocuments(text);
  const broken = documents.flatMap(({ errors }) => errors)[0];
  if (broken !== undefined) return fail('config', `${file} is no YAML: ${broken.message}`);
  const [header, commands, ...more] = documents.map((document) => document.toJS() as unknown);
  if (fieldsOf(header).appId === undefined || !Array.isArray(commands) || more.length > 0)
    return fail(
      'config',
      `${file} is no Maestro flow: it needs appId, then --- and a list of commands`,
    );
  known('flow', header, HEADER);
  return commands;
};

/** An item of a flow's list, which is one command. */
export const commandOf = (item: unknown): NamedCommand => {
  if (typeof item === 'string') return [item, null];
  const [first = ['', {}] as const, ...more] = Object.entries(fieldsOf(item));
  const [name, value] = first;
  if (more.length > 0)
    fail('config', `one command at a time: ${[first, ...more].map(([each]) => each).join(', ')}`);
  if (value === null) fail('config', `the Maestro command "${name}" says nothing`);
  return [name, value];
};

type Point = { readonly x: number; readonly y: number };
type Box = Point & { readonly width: number; readonly height: number };

const PERCENT = /^\s*(\d+(?:\.\d+)?)%\s*,\s*(\d+(?:\.\d+)?)%\s*$/;

/** `95%,50%`: a part of the box's width and height. Pixels are a phone's own, so they fail. */
export const pointIn = (point: unknown, box: Box): Point => {
  const parts = (PERCENT.exec(String(point)) ?? []).slice(1).map(Number);
  const [across, down] = parts;
  if (across === undefined || down === undefined || Math.max(across, down) > 100)
    return unknown(`point "${String(point)}"`);
  return { x: box.x + (box.width * across) / 100, y: box.y + (box.height * down) / 100 };
};

/** A number a field gives, as itself or as text; undefined when it gives none. */
export const numberOf = (what: string, value: unknown): number | undefined => {
  if (value === undefined || value === null) return undefined;
  const number = Number(value);
  return Number.isNaN(number) || typeof value === 'object'
    ? unknown(`${what} "${String(value)}"`)
    : number;
};
