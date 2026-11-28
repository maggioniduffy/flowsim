const svgNamespace = "http://www.w3.org/2000/svg";

export function createLogoMark(): SVGSVGElement {
  const svg = document.createElementNS(svgNamespace, "svg");
  svg.setAttribute("viewBox", "0 0 64 64");
  svg.setAttribute("class", "flow-logo-mark");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");

  const tile = document.createElementNS(svgNamespace, "path");
  tile.setAttribute("fill", "#1c1c1c");
  tile.setAttribute(
    "d",
    "M18 0h28a18 18 0 0 1 18 18v28a18 18 0 0 1-18 18H18A18 18 0 0 1 0 46V18A18 18 0 0 1 18 0Z",
  );

  const creamCurrent = document.createElementNS(svgNamespace, "path");
  creamCurrent.setAttribute("fill", "#f1efe8");
  creamCurrent.setAttribute(
    "d",
    "M9 15C16 10 21 12 26 18S38 33 45 36 52 37 55 34C53 40 49 42 44 40 35 38 29 30 23 23S14 15 9 15Z",
  );

  const yellowCurrent = document.createElementNS(svgNamespace, "path");
  yellowCurrent.setAttribute("fill", "#f5cf4b");
  yellowCurrent.setAttribute(
    "d",
    "M9 27C16 22 21 24 26 30S38 45 45 48 52 49 55 46C53 52 49 54 44 52 35 50 29 42 23 35S14 27 9 27Z",
  );

  svg.append(tile, creamCurrent, yellowCurrent);
  return svg;
}

export function createLogoLockup(
  title: string,
  variant: "bar" | "home",
): HTMLSpanElement {
  const lockup = document.createElement("span");
  lockup.className = `logo-lockup logo-lockup--${variant}`;
  lockup.append(createLogoMark());

  const wordmark = document.createElement("span");
  wordmark.className = "logo-wordmark";
  wordmark.textContent = title;
  lockup.append(wordmark);

  return lockup;
}
