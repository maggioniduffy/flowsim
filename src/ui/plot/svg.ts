/** Create an SVG element with attributes. */
export function svgNode<K extends keyof SVGElementTagNameMap>(
  name: K, attributes: Record<string, string | number>, text?: string,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}
