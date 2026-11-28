import { afterEach, describe, expect, it, vi } from "vitest";
import { createLogoLockup, createLogoMark } from "../src/ui/logo";

class SvgNodeStub {
  readonly attributes = new Map<string, string>();
  readonly children: SvgNodeStub[] = [];
  textContent = "";
  className = "";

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

describe("createLogoLockup", () => {
  it("includes the decorative mark and visible wordmark text", () => {
    const createElementNS = vi.fn(
      (_namespace: string, localName: string) => new SvgNodeStub(localName),
    );
    const createElement = vi.fn((localName: string) => new SvgNodeStub(localName));
    vi.stubGlobal("document", { createElement, createElementNS });

    const lockup = createLogoLockup("flowsim", "home") as unknown as SvgNodeStub;

    expect(lockup.className).toBe("logo-lockup logo-lockup--home");
    expect(lockup.children).toHaveLength(2);
    expect(lockup.children[0].localName).toBe("svg");
    expect(lockup.children[1].localName).toBe("span");
    expect(lockup.children[1].className).toBe("logo-wordmark");
    expect(lockup.children[1].textContent).toBe("flowsim");
  });
});
