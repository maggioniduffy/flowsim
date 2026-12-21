const format = new Intl.NumberFormat("en-US", { useGrouping: false, minimumFractionDigits: 3, maximumFractionDigits: 3 });
const slopeFormat = new Intl.NumberFormat("en-US", { useGrouping: false, minimumFractionDigits: 6, maximumFractionDigits: 6 });

export function csvNumber(value: number, slope = false): string {
  if (!Number.isFinite(value)) return "";
  return (slope ? slopeFormat : format).format(value);
}

export function csvRecord(fields: readonly string[]): string {
  return fields.map((field) => /[",\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field).join(",");
}

export function csvComments(label: string, value: string, encodeText = (text: string) => text): string[] {
  return value.split(/\r\n|\r|\n/).map((line) => csvRecord([`# ${label}`, encodeText(line)]));
}

/** Prefix user text that a spreadsheet could interpret as a formula. */
export function csvUserText(text: string): string {
  return /^[\s\p{Cc}]*[=+@＝＋＠－-]|^[\t\r\n]/u.test(text) ? "'" + text : text;
}
