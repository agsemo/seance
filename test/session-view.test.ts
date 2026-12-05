// The shared session renderer: which run outputs start open, and that a poll keeps the reader's choice.
// The renderer only needs a few DOM calls, so a small fake document stands in for a browser.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

class FakeNode {
  parent: FakeElement | null = null;
}

class FakeText extends FakeNode {
  readonly textContent: string;
  constructor(text: string) {
    super();
    this.textContent = text;
  }
}

class FakeElement extends FakeNode {
  readonly children: FakeNode[] = [];
  readonly attributes = new Map<string, string>();
  className = "";
  readonly tagName: string;
  constructor(tag: string) {
    super();
    this.tagName = tag;
  }
  appendChild(child: FakeNode): FakeNode {
    child.parent = this;
    this.children.push(child);
    return child;
  }
  get firstChild(): FakeNode | null {
    return this.children[0] ?? null;
  }
  removeChild(child: FakeNode): void {
    this.children.splice(this.children.indexOf(child), 1);
  }
  replaceChildren(...nodes: FakeNode[]): void {
    this.children.length = 0;
    for (const node of nodes) this.appendChild(node);
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  contains(node: unknown): boolean {
    for (let at = node instanceof FakeNode ? node : null; at !== null; at = at.parent) if (at === this) return true;
    return false;
  }
  descendants(): FakeElement[] {
    return this.children.flatMap((child) => (child instanceof FakeElement ? [child, ...child.descendants()] : []));
  }
  /** Supports the one selector the renderer uses. */
  querySelectorAll(selector: string): FakeElement[] {
    assert.equal(selector, "details[data-key]");
    return this.descendants().filter((node) => node.tagName === "details" && node.attributes.has("data-key"));
  }
  get text(): string {
    return this.children.map((child) => (child instanceof FakeText ? child.textContent : child instanceof FakeElement ? child.text : "")).join("");
  }
}

class FakeDetails extends FakeElement {
  open = false;
}

Object.assign(globalThis, {
  HTMLElement: FakeElement,
  HTMLDetailsElement: FakeDetails,
  document: {
    activeElement: null,
    createElement: (tag: string) => (tag === "details" ? new FakeDetails(tag) : new FakeElement(tag)),
    createTextNode: (text: string) => new FakeText(text),
  },
});

const { outputOpenByDefault, renderSession, swapSession } = await import("../web/js/session-view.js");
const { parseSessionView, toSessionModel } = await import("../web/js/view-model.js");

type View = ReturnType<typeof parseSessionView>;

async function lastSnapshot(): Promise<View> {
  const text = await readFile(new URL("fixtures/pages-session.json", import.meta.url), "utf8");
  const views = (JSON.parse(text) as { snapshots: unknown[] }).snapshots.map((s) => parseSessionView(s));
  const view = views.at(-1);
  assert.ok(view);
  return view;
}

/** The output sections of the timeline, keyed by data-key, with the row kind they belong to. */
function outputs(container: FakeElement): Map<string, FakeDetails> {
  const found = new Map<string, FakeDetails>();
  for (const node of container.querySelectorAll("details[data-key]")) {
    const key = node.getAttribute("data-key");
    if (key !== null && /row-/.test(key) && node instanceof FakeDetails) found.set(key, node);
  }
  return found;
}

function render(view: View): FakeElement {
  return renderSession(toSessionModel(view)) as unknown as FakeElement;
}

test("a failed run's output starts open and a passing run's output starts closed", async () => {
  const view = await lastSnapshot();
  const model = toSessionModel(view);
  const container = new FakeElement("div");
  swapSession(container as unknown as Element, render(view) as unknown as HTMLElement);

  const sections = outputs(container);
  const kinds = model.timeline.map((row) => row.kind);
  assert.ok(kinds.includes("run_failed") && kinds.includes("run_passed"), "the fixture has both kinds of run");
  for (const [key, details] of sections) {
    const row = model.timeline[Number(key.replace(/^.*row-/, ""))];
    assert.ok(row);
    assert.equal(details.open, row.kind === "run_failed", `${key} (${row.kind})`);
    assert.equal(details.open, outputOpenByDefault(row));
    if (row.kind === "run_failed") assert.ok(details.text.includes(row.run?.outputTail ?? "?"), "the failing input is shown");
  }
  assert.equal(sections.size, kinds.filter((kind) => kind === "run_failed" || kind === "run_passed").length);
});

test("a poll keeps a section the reader closed closed and one they opened open; a new failed run opens", async () => {
  const view = await lastSnapshot();
  const container = new FakeElement("div");
  swapSession(container as unknown as Element, render(view) as unknown as HTMLElement);

  const before = outputs(container);
  const failedKey = [...before].find(([, details]) => details.open)?.[0];
  const passedKey = [...before].find(([, details]) => !details.open)?.[0];
  assert.ok(failedKey !== undefined && passedKey !== undefined);
  before.get(failedKey)!.open = false;
  before.get(passedKey)!.open = true;

  const failedRow = view.timeline.find((row) => row.kind === "run_failed");
  assert.ok(failedRow);
  const grown: View = { ...view, timeline: [...view.timeline, { ...failedRow, at: (view.timeline.at(-1)?.at ?? 0) + 1000 }] };
  swapSession(container as unknown as Element, render(grown) as unknown as HTMLElement);

  const after = outputs(container);
  assert.equal(after.get(failedKey)?.open, false, "the reader closed it");
  assert.equal(after.get(passedKey)?.open, true, "the reader opened it");
  const newKey = `row-${grown.timeline.length - 1}`;
  assert.equal(after.get(newKey)?.open, true, "a new failed run starts open");
});

test("conversation renders literal message text without HTML and keeps approval separate", async () => {
  const view = await lastSnapshot();
  const text = '<img src=x onerror=alert(1)> Approved';
  const tree = render({ ...view, messages: [{ id: 1, role: "reviewer", text, createdAt: 1796428800000 }] });
  assert.ok(tree.text.includes(text));
  assert.ok(tree.text.includes("Conversation does not approve code"));
  assert.equal(tree.descendants().some(node => node.tagName === "img" || node.tagName === "script"), false);
});
