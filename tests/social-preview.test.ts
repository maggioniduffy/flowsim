import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const image = readFileSync(new URL("../public/og.jpg", import.meta.url));

function meta(key: string): string | undefined {
  return new RegExp(`<meta (?:name|property)="${key}" content="([^"]+)"`).exec(html)?.[1];
}

function jpegSize(data: Buffer): { width: number; height: number } | undefined {
  let at = 2;
  while (at + 9 < data.length && data[at] === 0xff) {
    const marker = data[at + 1] ?? 0;
    // SOF0 to SOF2 hold the frame size.
    if (marker >= 0xc0 && marker <= 0xc2) {
      return { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) };
    }
    at += 2 + data.readUInt16BE(at + 2);
  }
}

it("describes the site for link previews", () => {
  for (const key of ["description", "og:title", "og:description", "og:image:alt", "twitter:image:alt"]) {
    expect(meta(key), key).toBeTruthy();
  }
  expect(meta("og:type")).toBe("website");
  expect(meta("og:locale")).toBe("es_AR");
  expect(meta("twitter:card")).toBe("summary_large_image");
});

it("points at the preview image with an absolute address and its real size", () => {
  expect(meta("og:image")).toBe("https://flowsim-five.vercel.app/og.jpg");
  expect(meta("twitter:image")).toBe(meta("og:image"));
  expect(meta("og:image:type")).toBe("image/jpeg");
  expect(jpegSize(image)).toEqual({
    width: Number(meta("og:image:width")),
    height: Number(meta("og:image:height")),
  });
});
