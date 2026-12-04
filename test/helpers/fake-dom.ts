// A small stand-in for the browser DOM, enough to run web/js/edit-box.js and web/js/receipt.js in Node.
// It records every write to an element's text, and a textarea turns CRLF and CR into LF like a browser does.

type Listener = (event: { type: string }) => void;

export class FakeNode {
  parent: FakeElement | null = null;
}

export class FakeText extends FakeNode {
  data: string;
  constructor(data: string) {
    super();
    this.data = data;
  }
  get textContent(): string {
    return this.data;
  }
}

export class FakeElement extends FakeNode {
  readonly tagName: string;
  readonly childList: FakeNode[] = [];
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, Listener[]>();
  /** Every value written to textContent, in order. */
  readonly textWrites: string[] = [];
  className = "";
  hidden = false;
  open = false;
  #value = "";

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
  }

  get firstChild(): FakeNode | null {
    return this.childList[0] ?? null;
  }

  get textContent(): string {
    return this.childList.map((child) => (child instanceof FakeElement || child instanceof FakeText ? child.textContent : "")).join("");
  }

  set textContent(text: string) {
    this.textWrites.push(text);
    for (const child of this.childList) child.parent = null;
    this.childList.length = 0;
    if (text !== "") this.appendChild(new FakeText(text));
  }

  get value(): string {
    return this.#value;
  }

  set value(text: string) {
    this.#value = this.tagName === "TEXTAREA" ? text.replace(/\r\n?/g, "\n") : text;
  }

  appendChild<T extends FakeNode>(child: T): T {
    if (child.parent !== null) child.parent.removeChild(child);
    child.parent = this;
    this.childList.push(child);
    return child;
  }

  removeChild<T extends FakeNode>(child: T): T {
    const index = this.childList.indexOf(child);
    if (index < 0) throw new Error("removeChild: not a child");
    this.childList.splice(index, 1);
    child.parent = null;
    return child;
  }

  replaceChildren(...children: FakeNode[]): void {
    for (const child of this.childList) child.parent = null;
    this.childList.length = 0;
    for (const child of children) this.appendChild(child);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  dispatch(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener({ type });
  }

  focus(): void {
    fakeDocument.activeElement = this;
  }

  contains(node: FakeNode | null): boolean {
    for (let at = node; at !== null; at = at.parent) if (at === this) return true;
    return false;
  }

  closest(): FakeElement | null {
    return null;
  }

  querySelector(): FakeElement | null {
    return null;
  }

  querySelectorAll(): FakeElement[] {
    return [];
  }

  /** Every element below this one, depth first. */
  descendants(): FakeElement[] {
    const out: FakeElement[] = [];
    for (const child of this.childList) {
      if (child instanceof FakeElement) out.push(child, ...child.descendants());
    }
    return out;
  }

  /** The first element below this one whose class list holds `name`. */
  byClass(name: string): FakeElement | undefined {
    return this.descendants().find((node) => node.className.split(/\s+/).includes(name));
  }

  byTag(tag: string): FakeElement | undefined {
    return this.descendants().find((node) => node.tagName === tag.toUpperCase());
  }
}

class FakeDetails extends FakeElement {}

const fakeDocument = {
  activeElement: null as FakeElement | null,
  hidden: false,
  title: "",
  byId: new Map<string, FakeElement>(),
  listeners: new Map<string, Listener[]>(),
  createElement(tag: string): FakeElement {
    return tag.toLowerCase() === "details" ? new FakeDetails(tag) : new FakeElement(tag);
  },
  createTextNode(text: string): FakeText {
    return new FakeText(text);
  },
  getElementById(id: string): FakeElement | null {
    return this.byId.get(id) ?? null;
  },
  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  },
};

export type FakeDocument = typeof fakeDocument;

export interface FakeTimers {
  /** Callbacks waiting on window.setTimeout, oldest first. */
  pending: Array<{ id: number; ms: number; run: () => void }>;
  /** Runs the oldest waiting callback. */
  runNext: () => void;
}

const GLOBALS = ["document", "window", "location", "HTMLElement", "HTMLDetailsElement"] as const;

/**
 * Puts the fake document, window and location on globalThis. Returns the document, the timers
 * and a function that puts the previous globals back.
 */
export function installFakeDom(pathname = "/"): { document: FakeDocument; timers: FakeTimers; restore: () => void } {
  const scope = globalThis as unknown as Record<string, unknown>;
  const saved = GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  fakeDocument.activeElement = null;
  fakeDocument.hidden = false;
  fakeDocument.title = "";
  fakeDocument.byId.clear();
  fakeDocument.listeners.clear();

  let nextId = 1;
  const timers: FakeTimers = {
    pending: [],
    runNext() {
      const timer = timers.pending.shift();
      if (timer === undefined) throw new Error("No timer is waiting.");
      timer.run();
    },
  };
  const fakeWindow = {
    setTimeout(run: () => void, ms: number): number {
      const id = nextId++;
      timers.pending.push({ id, ms, run });
      return id;
    },
    clearTimeout(id: number): void {
      timers.pending = timers.pending.filter((timer) => timer.id !== id);
    },
  };
  const values: Record<(typeof GLOBALS)[number], unknown> = {
    document: fakeDocument,
    window: fakeWindow,
    location: { pathname },
    HTMLElement: FakeElement,
    HTMLDetailsElement: FakeDetails,
  };
  for (const name of GLOBALS) {
    Object.defineProperty(scope, name, { value: values[name], configurable: true, writable: true });
  }
  return {
    document: fakeDocument,
    timers,
    restore() {
      for (const [name, descriptor] of saved) {
        if (descriptor === undefined) Reflect.deleteProperty(scope, name);
        else Object.defineProperty(scope, name, descriptor);
      }
    },
  };
}

/** Lets pending promise callbacks and crypto.subtle work finish. */
export async function settle(rounds = 20): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
}
