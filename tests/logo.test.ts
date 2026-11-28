import { afterEach, describe, expect, it, vi } from "vitest";
import { createLogoMark } from "../src/ui/logo";

class SvgNodeStub {
  readonly attributes = new Map<string, string>();
  readonly children: SvgNodeStub[] = [];

  constructor(readonly localName: string) {}

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  append(...nodes: SvgNodeStub[]): void {
    this.children.push(...nodes);
  }
}

afterEach(() => vi.unstubAllGlobals());

describe("createLogoMark", () => {
  it("builds an accessible decorative SVG tile with three paths", () => {
    const createElementNS = vi.fn(
      (_namespace: string, localName: string) => new SvgNodeStub(localName),
    );
    vi.stubGlobal("document", { createElementNS });

    const logo = createLogoMark() as unknown as SvgNodeStub;

    expect(createElementNS).toHaveBeenCalledTimes(4);
    expect(createElementNS).toHaveBeenCalledWith(
      "http://www.w3.org/2000/svg",
      "svg",
    );
    expect(logo.localName).toBe("svg");
    expect(logo.attributes.get("aria-hidden")).toBe("true");
    expect(logo.attributes.get("focusable")).toBe("false");
    expect(logo.children.map((child) => child.localName)).toEqual([
      "path",
      "path",
      "path",
    ]);
  });
});
