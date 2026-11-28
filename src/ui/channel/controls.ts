import type { ChannelIssue } from "../../results/channel-controller";
import { element } from "../dom";
import { channelIssues, type Language } from "../i18n";

export function button(text: string, action?: () => void, primary = false): HTMLButtonElement {
  const node = element("button", text, primary ? "pill primary" : "pill");
  node.type = action ? "button" : "submit";
  if (action) node.addEventListener("click", action);
  return node;
}

export function grid(...children: HTMLElement[]): HTMLDivElement {
  const node = element("div", undefined, "channel-fields");
  node.append(...children);
  return node;
}

export function group(label: string, ...children: HTMLElement[]): HTMLFieldSetElement {
  const node = element("fieldset");
  node.append(element("legend", label), ...children);
  return node;
}

export function labelled<T extends HTMLElement>(text: string, node: T): HTMLLabelElement {
  const label = element("label", undefined, "channel-field");
  label.append(element("span", text), node);
  return label;
}

export function field(
  text: string, value: string, onChange: (value: string) => void,
  kind: "number" | "text" | "textarea" = "number", key?: string,
): HTMLLabelElement {
  const input = kind === "textarea" ? element("textarea") : element("input");
  if (input instanceof HTMLInputElement) {
    input.type = kind === "number" ? kind : "text";
    if (kind === "number") input.step = "any";
  } else input.rows = 2;
  input.value = value;
  if (key) input.dataset.channelFocus = key;
  input.addEventListener("input", () => onChange(input.value));
  return labelled(text, input);
}

export function choice<T extends string>(
  text: string, value: T, options: ReadonlyArray<readonly [T, string]>, onChange: (value: T) => void, key?: string,
): HTMLLabelElement {
  const select = element("select");
  if (key) select.dataset.channelFocus = key;
  for (const [id, name] of options) {
    const option = element("option", name);
    option.value = id;
    select.append(option);
  }
  select.value = value;
  select.addEventListener("change", () => onChange(select.value as T));
  return labelled(text, select);
}

export function issueMessage({ code, path }: ChannelIssue, language: Language): HTMLSpanElement {
  const message = element("span", channelIssues[language][code]);
  message.append(" ", element("code", path, "num"));
  return message;
}

export function download(file: { name: string; content: string }, mime: string): void {
  const url = URL.createObjectURL(new Blob([file.content], { type: mime }));
  const anchor = element("a");
  anchor.href = url;
  anchor.download = file.name;
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
