import { fail, line, maxFeatures, maxPositions, ring, type GeometryFeature } from "./shared";

interface Element {
  tag: string;
  name: string;
  attrs: Map<string, string>;
  children: Element[];
  text: string;
}

function invalid(): never {
  return fail("invalid-kml", "Invalid or unsupported KML XML");
}

// XML 1.0 §§2.2, 2.7, 4.1, 4.6: https://www.w3.org/TR/xml/
const predefined = new Map([
  ["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"],
]);

const kmlNamespaces = new Set([
  "http://www.opengis.net/kml/2.2",
  "http://www.opengis.net/kml/2.3",
  // Legacy namespace constants in the WorldWind KML parser:
  // https://worldwind.arc.nasa.gov/java/v2.1.0/javadoc/constant-values.html
  "http://earth.google.com/kml/2.0",
  "http://earth.google.com/kml/2.1",
  "http://earth.google.com/kml/2.2",
]);

function textValue(text: string): string {
  return text.replace(/&(?:([a-zA-Z]+)|#([0-9]{1,8})|#x([0-9a-fA-F]{1,8}));|&/g, (_match, entity?: string, decimal?: string, hex?: string) => {
    if (entity) return predefined.get(entity) ?? invalid();
    const code = decimal ? Number(decimal) : hex ? parseInt(hex, 16) : -1;
    if (code !== 9 && code !== 10 && code !== 13 && !(code >= 32 && code <= 0xd7ff)
      && !(code >= 0xe000 && code <= 0xfffd) && !(code >= 0x10000 && code <= 0x10ffff))
      return invalid();
    return String.fromCodePoint(code);
  });
}

function xml(source: string): Element {
  const stack: Element[] = [];
  const tagPattern = /<\/?([a-zA-Z_][\w.:-]{0,127})/y;
  const attrPattern = /\s+([a-zA-Z_][\w.:-]{0,127})\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
  const endPattern = /\s*(\/?>)/y;
  let root: Element | undefined, at = 0, nodes = 0;
  const append = (value: string) => {
    const current = stack.at(-1);
    if (current) current.text += value;
    else if (value.trim()) invalid();
  };
  const section = (opening: number, close: string, keep = false) => {
    const start = at + opening, end = source.indexOf(close, start);
    if (end < 0) invalid();
    if (keep) append(source.slice(start, end));
    at = end + close.length;
  };
  while (at < source.length) {
    if (source[at] !== "<") {
      const end = source.indexOf("<", at);
      const stop = end < 0 ? source.length : end;
      append(textValue(source.slice(at, stop)));
      at = stop;
      continue;
    }
    if (source.startsWith("<!--", at)) { section(4, "-->"); continue; }
    if (source.startsWith("<![CDATA[", at)) { section(9, "]]>", true); continue; }
    if (source.startsWith("<?", at)) { section(2, "?>"); continue; }
    // There is no DTD parser, entity resolver or link loader.
    tagPattern.lastIndex = at;
    const match = tagPattern.exec(source);
    if (!match) return invalid();
    const close = source[at + 1] === "/", tag = match[1];
    at = tagPattern.lastIndex;
    const attrs: Map<string, string> = new Map();
    if (!close) {
      while (true) {
        attrPattern.lastIndex = at;
        const attr = attrPattern.exec(source);
        if (!attr) break;
        if (attrs.size >= 128) fail("size-limit", "Too many KML XML attributes");
        if (attrs.has(attr[1])) return invalid();
        attrs.set(attr[1], textValue(attr[2] ?? attr[3]));
        at = attrPattern.lastIndex;
      }
    }
    endPattern.lastIndex = at;
    const end = endPattern.exec(source);
    if (!end) return invalid();
    at = endPattern.lastIndex;
    const empty = end[1] === "/>";
    if (close) {
      if (empty || stack.pop()?.tag !== tag) return invalid();
      continue;
    }
    const colon = tag.indexOf(":");
    const prefix = colon < 0 ? "" : tag.slice(0, colon), local = tag.slice(colon + 1);
    const key = prefix ? "xmlns:" + prefix : "xmlns";
    let namespace = attrs.get(key);
    for (let i = stack.length - 1; namespace === undefined && i >= 0; i--) namespace = stack[i].attrs.get(key);
    if (prefix && namespace === undefined) return invalid();
    const name = !namespace || kmlNamespaces.has(namespace) ? local : "";
    if (++nodes > 250_000 || stack.length >= 64) fail("size-limit", "KML XML contains too many nested elements");
    const element: Element = { tag, name, attrs, children: [], text: "" };
    const parent = stack.at(-1);
    if (parent) parent.children.push(element);
    else if (root) return invalid();
    else root = element;
    if (!empty) stack.push(element);
  }
  if (stack.length || !root) return invalid();
  return root;
}

const child = (node: Element | undefined, name: string) => node?.children.find((el) => el.name === name);

function coordinates(node: Element | undefined, limit: number): number[][] {
  const value = child(node, "coordinates")?.text.trim();
  if (!value) return invalid();
  const tuples = value.split(/\s+/, limit + 1);
  if (tuples.length > limit) fail("size-limit", "Too many KML positions");
  return tuples.map((tuple) => {
    const parts = tuple.split(",", 3);
    if (!parts[0] || !parts[1] || !parts.slice(0, 2).every((n) => /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(n)))
      return invalid();
    return [Number(parts[0]), Number(parts[1])];
  });
}

function attributes(placemark: Element): Record<string, unknown> {
  const entries: [string, string][] = [];
  for (const el of placemark.children) {
    if (el.name === "description") entries.push([el.name, el.text]);
    if (el.name === "ExtendedData") {
      for (const item of el.children) {
        if (item.name === "Data") {
          const name = item.attrs.get("name"), value = child(item, "value");
          if (name && value) entries.push([name, value.text]);
        }
        if (item.name === "SchemaData")
          for (const field of item.children) {
            const name = field.attrs.get("name");
            if (field.name === "SimpleData" && name) entries.push([name, field.text]);
          }
      }
    }
  }
  return Object.fromEntries(entries);
}

// OGC 12-007r2 §§9–10: https://docs.ogc.org/is/12-007r2/12-007r2.html
export function readKml(source: string, baseName: string): GeometryFeature[] {
  const root = xml(source), result: GeometryFeature[] = [];
  if (root.name !== "kml") return invalid();
  let remainingPositions = maxPositions;
  function readCoordinates(node: Element | undefined) {
    const points = coordinates(node, remainingPositions);
    remainingPositions -= points.length;
    return points;
  }
  function geometry(node: Element, name: string, attrs: Record<string, unknown>): void {
    if (node.name === "MultiGeometry") {
      for (const item of node.children) geometry(item, name, attrs);
    } else if (node.name === "Polygon" || node.name === "LineString") {
      if (result.length >= maxFeatures) fail("size-limit", "Too many features");
      if (node.name === "LineString") {
        result.push({ name, attributes: attrs, geometry: { type: "LineString", coordinates: line(readCoordinates(node)) } });
      } else {
        const outer = child(node, "outerBoundaryIs");
        const rings = [ring(readCoordinates(child(outer, "LinearRing")))];
        for (const inner of node.children.filter((el) => el.name === "innerBoundaryIs"))
          rings.push(ring(readCoordinates(child(inner, "LinearRing"))));
        result.push({ name, attributes: attrs, geometry: { type: "Polygon", coordinates: rings } });
      }
    }
  }
  function visit(node: Element): void {
    if (node.name === "Placemark") {
      const name = child(node, "name")?.text.trim() || baseName;
      const attrs = attributes(node);
      for (const el of node.children) geometry(el, name, attrs);
    }
    if (node.name === "kml" || node.name === "Document" || node.name === "Folder")
      for (const el of node.children) visit(el);
  }
  visit(root);
  if (!result.length) fail("invalid-geometry", "No polygon or line geometry was found");
  return result;
}
