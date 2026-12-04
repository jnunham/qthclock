/**
 * Smooth panel updates. Panels describe their content as an HTML string;
 * rather than replacing everything (which makes the browser throw away and
 * repaint the whole panel every few seconds, visible as a flash or stutter
 * on a Raspberry Pi), morph() leaves the page untouched when nothing
 * changed and otherwise changes only the text and attributes that differ.
 *
 * Every write to an element managed this way must go through morph(): it
 * remembers the last HTML per element to skip identical updates.
 */

const last = new WeakMap<Element, string>();

export function morph(el: Element, html: string): void {
  if (last.get(el) === html) return;
  last.set(el, html);
  const t = document.createElement("template");
  t.innerHTML = html;
  patchChildren(el, t.content);
}

function patchChildren(to: Node, from: Node): void {
  const have = Array.from(to.childNodes);
  const want = Array.from(from.childNodes);
  want.forEach((node, i) => {
    const old = have[i];
    if (!old) {
      to.appendChild(node);
    } else if (old.nodeType !== node.nodeType || old.nodeName !== node.nodeName) {
      to.replaceChild(node, old);
    } else if (old.nodeType === Node.ELEMENT_NODE) {
      patchAttributes(old as Element, node as Element);
      patchChildren(old, node);
    } else if (old.nodeValue !== node.nodeValue) {
      old.nodeValue = node.nodeValue; // text and comments
    }
  });
  for (let i = have.length - 1; i >= want.length; i--) to.removeChild(have[i]);
}

function patchAttributes(old: Element, want: Element): void {
  for (const { name } of Array.from(old.attributes)) {
    if (!want.hasAttribute(name)) old.removeAttribute(name);
  }
  for (const { name, value } of Array.from(want.attributes)) {
    if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  }
}
