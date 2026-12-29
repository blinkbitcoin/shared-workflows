import type { Point, ScreenNode } from '../../src/domain/web-screen.mts';
import type { PhoneEvent, WebPhone } from '../../src/ports/web-phone.mts';

/** An element in the middle of the screen that a touch reaches, with what the test is about. */
export const nodeOf = (fields: Partial<ScreenNode>): ScreenNode => {
  const box = { x: 0, y: 400, width: 100, height: 20, ...fields.box };
  return {
    texts: [],
    id: '',
    at: { x: box.x + 50, y: box.y + 10 },
    clickable: true,
    enabled: true,
    checked: null,
    within: [],
    ...fields,
    box,
  };
};

export const textNode = (text: string, fields: Partial<ScreenNode> = {}): ScreenNode =>
  nodeOf({ texts: [text], ...fields });

const shortly = ({ x, y }: Point): string => `${Math.round(x)},${Math.round(y)}`;

/**
 * A phone with a screen the test decides, by the time that has gone by on it: a pause only
 * moves its clock on. It keeps what it was asked to do, in words.
 */
export class FakePhone implements WebPhone {
  readonly size = { width: 100, height: 1000 };
  readonly done: string[] = [];
  now = 0;
  draw: (phone: FakePhone) => readonly ScreenNode[];
  busyUntil = 0;
  broken = false;
  typing = false;

  constructor(draw: readonly ScreenNode[] | ((phone: FakePhone) => readonly ScreenNode[]) = []) {
    this.draw = typeof draw === 'function' ? draw : () => draw;
  }

  did(what: string): boolean {
    return this.done.includes(what);
  }

  async screen(): Promise<readonly ScreenNode[]> {
    if (this.broken) throw new Error('Target page, context or browser has been closed');
    return this.draw(this);
  }

  private note = async (what: string): Promise<void> => {
    this.done.push(what);
  };

  open = ({ clear, link }: { readonly clear: boolean; readonly link?: string }) =>
    this.note(`${clear ? 'open cleared' : 'open'}${link === undefined ? '' : ` with ${link}`}`);
  stop = () => this.note('stop');
  keyboardOpen = async () => this.typing;
  touch = (at: Point) => this.note(`touch ${shortly(at)}`);
  drag = (from: Point, to: Point) => this.note(`drag ${shortly(from)} to ${shortly(to)}`);
  scroll = (by: number) => this.note(`scroll ${Math.round(by)}`);
  type = (text: string) => this.note(`type ${text}`);
  erase = (characters?: number) =>
    this.note(characters === undefined ? 'erase' : `erase ${characters}`);
  enter = () => this.note('enter');
  hideKeyboard = () => this.note('hide keyboard');
  setOnline = (online: boolean) => this.note(online ? 'online' : 'offline');
  tell = (event: PhoneEvent, value?: unknown) =>
    this.note(value === undefined ? event : `${event} ${JSON.stringify(value)}`);
  picture = async () => new Uint8Array([1, 2, 3]);
  log = () => ['log: started'];
  refused = () => ['https://outside.example'];
  busy = async () => this.now < this.busyUntil;
  close = () => this.note('close');

  elapsed = () => this.now;

  async pause(ms: number): Promise<void> {
    this.now += ms;
  }
}
