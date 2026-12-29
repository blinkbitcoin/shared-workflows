/*
 * As much of a web page as `runtime/web-screen.cjs` looks at: elements with a place, a style
 * and what is in them, the last drawn on top. Its selectors are lists of `tag`, `[name]` and
 * `[name="value"]`, which is all the reader uses.
 */

type Rect = readonly [x: number, y: number, width: number, height: number];

export type ElementFields = {
  readonly tag?: string;
  readonly at?: Rect;
  /** Where each line of it is, for a text in a sentence that goes on to the next line. */
  readonly lines?: readonly Rect[];
  readonly text?: string;
  readonly attributes?: Readonly<Record<string, string>>;
  readonly style?: Readonly<Record<string, string>>;
  readonly value?: string;
  readonly type?: string;
  readonly checked?: boolean;
  /** Whether what is around the element cuts it off, so it has a place but is not drawn. */
  readonly clipped?: boolean;
  readonly children?: readonly FakeElement[];
};

const STYLE = {
  backgroundColor: 'rgba(0, 0, 0, 0)',
  backgroundImage: 'none',
  cursor: 'auto',
  display: 'block',
  opacity: '1',
  pointerEvents: 'auto',
};

const boxOf = ([x, y, width, height]: Rect) => ({ x, y, width, height });

const linesOf = ({ lines }: ElementFields, whole: Rect) => lines ?? [whole];

export class FakeElement {
  readonly tagName: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly FakeElement[];
  readonly computed: Record<string, string>;
  readonly checked: boolean | undefined;
  readonly value: string | undefined;
  readonly type: string | undefined;
  readonly set: string[] = [];
  focused = false;
  parent: FakeElement | null = null;
  private readonly rect: Rect;
  private readonly lines: readonly Rect[];
  private readonly clipped: boolean;
  private readonly text: string;

  constructor(fields: ElementFields) {
    this.tagName = fields.tag ?? 'DIV';
    this.attributes = fields.attributes ?? {};
    this.children = fields.children ?? [];
    this.computed = { ...STYLE, ...fields.style };
    this.checked = fields.checked;
    this.value = fields.value;
    this.type = fields.type;
    this.rect = fields.at ?? [0, 0, 100, 20];
    this.lines = linesOf(fields, this.rect);
    this.text = fields.text ?? '';
    this.clipped = fields.clipped ?? false;
    for (const child of this.children) child.parent = this;
  }

  get innerText(): string {
    // biome-ignore lint/performance/useDomNodeTextContent: this is what makes it up
    return [this.text, ...this.children.map((child) => child.innerText)].join('');
  }

  get textContent(): string {
    // biome-ignore lint/performance/useDomNodeTextContent: the two are one here
    return this.innerText;
  }

  get childNodes(): unknown[] {
    return [{ nodeType: 3, nodeValue: this.text }, ...this.children];
  }

  get parentElement(): FakeElement | null {
    return this.parent;
  }

  get disabled(): boolean {
    return this.hasAttribute('disabled');
  }

  /** The element's own style, which a look by point is done under. */
  get style() {
    return {
      getPropertyValue: () => this.computed.pointerEvents ?? '',
      getPropertyPriority: () => '',
      setProperty: (_name: string, value: string, priority: string) => {
        this.set.push(`${value} ${priority}`.trim());
        this.computed.pointerEvents = value;
      },
    };
  }

  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }

  hasAttribute(name: string): boolean {
    return name in this.attributes;
  }

  getBoundingClientRect() {
    return boxOf(this.rect);
  }

  getClientRects(): unknown[] {
    return ['none', 'contents'].includes(this.computed.display ?? '') ? [] : this.lines.map(boxOf);
  }

  matches(selectors: string): boolean {
    return selectors.split(',').some((selector) => {
      const tag = /^[a-z]+/.exec(selector)?.[0];
      const asked = [...selector.matchAll(/\[([a-z-]+)(?:="([^"]*)")?\]/g)];
      return (
        (tag === undefined || tag === this.tagName.toLowerCase()) &&
        asked.every(([, name, value]) =>
          value === undefined
            ? this.hasAttribute(String(name))
            : this.getAttribute(String(name)) === value,
        )
      );
    });
  }

  closest(selectors: string): FakeElement | null {
    if (this.matches(selectors)) return this;
    return this.parent?.closest(selectors) ?? null;
  }

  contains(other: FakeElement): boolean {
    return this === other || this.children.some((child) => child.contains(other));
  }

  /** The element and all in it, in drawing order. */
  all(): FakeElement[] {
    return [this, ...this.children.flatMap((child) => child.all())];
  }

  querySelectorAll(selectors: string): FakeElement[] {
    return this.all()
      .slice(1)
      .filter((element) => element.matches(selectors));
  }

  holds(x: number, y: number): boolean {
    const inLine = ([left, top, width, height]: Rect) =>
      x >= left && y >= top && x < left + width && y < top + height;
    return !this.clipped && this.lines.some(inLine);
  }

  focus(): void {
    this.focused = true;
  }
}

export const element = (fields: ElementFields): FakeElement => new FakeElement(fields);

/** A window 100 by 200 with these elements in its body. */
export const fakePage = (...children: FakeElement[]) => {
  const body = element({ tag: 'BODY', at: [0, 0, 100, 200], children });
  const listeners: (() => void)[] = [];
  const timers: { readonly ms: number; readonly run: () => void }[] = [];
  return {
    innerWidth: 100,
    innerHeight: 200,
    getComputedStyle: ({ computed }: FakeElement) => computed,
    document: {
      body,
      querySelectorAll: (selectors: string) => body.querySelectorAll(selectors),
      elementsFromPoint: (x: number, y: number) =>
        body
          .all()
          .filter((one) => one.computed.pointerEvents !== 'none' && one.holds(x, y))
          .toReversed(),
    },
    addEventListener: (_event: string, listener: () => void) => listeners.push(listener),
    setTimeout: (run: () => void, ms: number) => timers.push({ ms, run }),
    /** Lets this long go by. */
    pass: (most: number) => {
      for (const { ms, run } of timers) if (ms <= most) run();
    },
    click: () => {
      for (const listener of listeners) listener();
    },
  };
};
