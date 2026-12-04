// "Watch it happen": four beats from the recorded session, shown one at a time in a loop.
// The beats are plain HTML. Without JavaScript, or with reduced motion, they stay a static
// numbered strip; this module only adds the class that stacks them and the controls.

import { el, replaceChildren } from "./dom.js";

/** How long each beat stays on screen, in milliseconds. The last one includes the typing. */
const BEAT_MS = [2600, 2800, 3400, 5200];
/** The extra pause after the last beat, before the loop starts again. */
const LOOP_PAUSE_MS = 1800;
/** One typed character on the terminal line. */
const TYPE_MS = 28;
/** The pause between two typed lines. */
const LINE_PAUSE_MS = 350;

/**
 * @typedef {object} TypedLine
 * @property {HTMLElement} node
 * @property {string} text
 * @property {Text} done
 * @property {Text} rest
 */

/**
 * @template {Element} T
 * @param {HTMLElement} root
 * @param {string} selector
 * @param {{ new (): T }} type
 * @returns {T}
 */
function one(root, selector, type) {
  const node = root.querySelector(selector);
  if (!(node instanceof type)) throw new Error(`The story is missing ${selector}. Reload the page.`);
  return node;
}

/**
 * Play the story inside `root` while `reduce` does not match; show the static strip while it does.
 * @param {HTMLElement} root
 * @param {MediaQueryList} reduce
 */
export function mountStory(root, reduce) {
  const beats = [...root.querySelectorAll(".beat")].filter((node) => node instanceof HTMLElement);
  const steps = [...root.querySelectorAll(".story__step")].filter((node) => node instanceof HTMLButtonElement);
  const panel = one(root, ".story__panel", HTMLElement);
  const toggle = one(root, ".story__toggle", HTMLButtonElement);
  const announcer = one(root, "[aria-live]", HTMLElement);
  if (beats.length === 0 || steps.length !== beats.length) {
    throw new Error("The story is missing its beats or step buttons. Reload the page.");
  }
  const last = beats.length - 1;
  const lines = [...root.querySelectorAll(".story-type")].filter((node) => node instanceof HTMLElement).map((node) => ({ node, text: node.textContent ?? "" }));

  let current = 0;
  let live = false;
  let userPaused = false;
  let inView = typeof IntersectionObserver === "undefined";
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let beatTimer;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let typeTimer;

  const running = () => live && !userPaused && inView && !document.hidden;

  /** Show every terminal line in full. */
  function finishTyping() {
    clearTimeout(typeTimer);
    for (const line of lines) line.node.textContent = line.text;
  }

  /** Type the terminal lines one character at a time; the untyped rest keeps its space. */
  function startTyping() {
    clearTimeout(typeTimer);
    /** @type {TypedLine[]} */
    const typed = lines.map((line) => {
      const done = document.createTextNode("");
      const rest = document.createTextNode(line.text);
      replaceChildren(line.node, [done, el("span", { class: "story__untyped" }, rest)]);
      return { ...line, done, rest };
    });
    let index = 0;
    let count = 0;
    const tick = () => {
      const line = typed[index];
      if (line === undefined) return;
      count += 1;
      line.done.data = line.text.slice(0, count);
      line.rest.data = line.text.slice(count);
      if (count < line.text.length) {
        typeTimer = setTimeout(tick, TYPE_MS);
        return;
      }
      line.node.textContent = line.text;
      index += 1;
      count = 0;
      if (index < typed.length) typeTimer = setTimeout(tick, LINE_PAUSE_MS);
    };
    typeTimer = setTimeout(tick, LINE_PAUSE_MS);
  }

  /**
   * @param {number} index
   * @param {boolean} announce  true when the visitor chose the step
   */
  function show(index, announce) {
    current = index;
    beats.forEach((beat, i) => beat.classList.toggle("is-current", i === index));
    steps.forEach((step, i) => {
      if (i === index) step.setAttribute("aria-current", "step");
      else step.removeAttribute("aria-current");
    });
    if (index === last) startTyping();
    else finishTyping();
    if (announce) {
      const caption = beats[index]?.querySelector(".beat__caption")?.textContent?.replace(/^\s*\d+\s*/, "") ?? "";
      announcer.textContent = `Step ${index + 1} of ${beats.length}: ${caption}`;
    }
  }

  function schedule() {
    clearTimeout(beatTimer);
    if (!running()) return;
    const wait = (BEAT_MS[current] ?? BEAT_MS[0] ?? 3000) + (current === last ? LOOP_PAUSE_MS : 0);
    beatTimer = setTimeout(() => {
      show(current === last ? 0 : current + 1, false);
      schedule();
    }, wait);
  }

  /** @param {boolean} paused */
  function setPaused(paused) {
    userPaused = paused;
    toggle.textContent = paused ? "Play" : "Pause";
    if (paused) finishTyping();
    schedule();
  }

  function enable() {
    live = true;
    root.classList.add("story--live");
    panel.hidden = false;
    show(current, false);
    schedule();
  }

  function disable() {
    live = false;
    clearTimeout(beatTimer);
    finishTyping();
    root.classList.remove("story--live");
    panel.hidden = true;
    for (const beat of beats) beat.classList.remove("is-current");
  }

  toggle.addEventListener("click", () => setPaused(!userPaused));
  steps.forEach((step, i) =>
    step.addEventListener("click", () => {
      setPaused(true);
      show(i, true);
    }),
  );
  document.addEventListener("visibilitychange", schedule);
  if (typeof IntersectionObserver !== "undefined") {
    new IntersectionObserver(
      (entries) => {
        inView = entries.some((entry) => entry.isIntersecting);
        schedule();
      },
      { threshold: 0.3 },
    ).observe(root);
  }
  reduce.addEventListener("change", () => (reduce.matches ? disable() : enable()));
  if (!reduce.matches) enable();
}
