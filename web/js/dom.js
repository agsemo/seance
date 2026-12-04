// Small element builders. Text is always set with textContent, never parsed as HTML.

/**
 * @typedef {string | Node | null | undefined | false} Child
 * @typedef {{ class?: string, attrs?: Record<string, string> }} Options
 */

/**
 * Create an element with an optional class, attributes and children.
 * String children become text nodes; null, undefined and false are skipped.
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Options} [options]
 * @param {Child[]} children
 * @returns {HTMLElementTagNameMap[K]}
 */
export function el(tag, options = {}, ...children) {
  const node = document.createElement(tag);
  if (options.class !== undefined) node.className = options.class;
  if (options.attrs !== undefined) {
    for (const [name, value] of Object.entries(options.attrs)) node.setAttribute(name, value);
  }
  append(node, children);
  return node;
}

/**
 * Append children to a node, turning strings into text nodes.
 * @param {Node} node
 * @param {Child[]} children
 */
export function append(node, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
}

/**
 * Replace every child of a node with the given children.
 * @param {Node} node
 * @param {Child[]} children
 */
export function replaceChildren(node, children) {
  while (node.firstChild !== null) node.removeChild(node.firstChild);
  append(node, children);
}
