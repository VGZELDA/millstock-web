/** Shared by the web forms, file/photo readers and tests. SQL migration 009
 * mirrors this grammar: ordered positive decimals, two or three dimensions,
 * separators are non-numeric characters (spaces included), optional mm suffix.
 * A single dot inside a number is a decimal point, not a dimension separator.
 */
export type Dimensions = { width: number; thickness: number; length: number | null };
const pattern = /^\s*(\d+(?:\.\d+)?)[^\d.]+(\d+(?:\.\d+)?)(?:[^\d.]+(\d+(?:\.\d+)?))?\s*(?:mm)?\s*$/i;

export function parseSize(text: string): Dimensions | null {
  const match = text.match(pattern);
  if (!match) return null;
  const values = match.slice(1).filter(v => v !== undefined).map(Number);
  if (values.some(n => !Number.isFinite(n) || n <= 0)) return null;
  return { width: values[0], thickness: values[1], length: values[2] ?? null };
}
const decimalKey = (value: string) => {
  const [whole, fraction = ""] = value.split(".");
  const first = whole.replace(/^0+(?=\d)/, ""), last = fraction.replace(/0+$/, "");
  return last ? `${first}.${last}` : first;
};
export function canonicalSize(text: string): string | null {
  if (!parseSize(text)) return null;
  return (text.match(/\d+(?:\.\d+)?/g) ?? []).map(decimalKey).join("x");
}
/** Supports incomplete input too, so suggestions can update while typing. */
export function sizeSearchKey(text: string): string {
  const clean = text.trim().replace(/\s*mm\s*$/i, "").trim();
  if (!/^\d/.test(clean)) return clean.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const key = (clean.match(/\d+(?:\.\d+)?/g) ?? []).map(decimalKey).join("x");
  return key + (/[^\d.]$/.test(clean) ? "x" : /\.$/.test(clean) ? "." : "");
}
export function dimensionKey(size: { width:number; thickness:number; length?:number|null }): string {
  return [size.width, size.thickness, ...(size.length == null ? [] : [size.length])].join("x");
}
export function sameSize(item: {width:number;thickness:number;length?:number|null}, size: Dimensions): boolean {
  return item.width === size.width && item.thickness === size.thickness && (item.length ?? null) === size.length;
}
