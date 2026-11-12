export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function assert(ok: unknown, message: string, status = 422): asserts ok {
  if (!ok) throw new HttpError(status, message);
}

export function phoneNumber(raw: unknown): string {
  let value = String(raw ?? "").replace(/\D/g, "");
  if (value.length === 12 && value.startsWith("91")) value = value.slice(2);
  if (value.length === 11 && value.startsWith("0")) value = value.slice(1);
  assert(/^[6-9]\d{9}$/.test(value), "Enter a valid 10-digit Indian mobile number.");
  return value;
}

export const phoneEmail = (phone: string) => `staff-${phone}@phone.millstock.invalid`;

export function password(value: unknown): string {
  assert(typeof value === "string" && value.length >= 8 && value.length <= 128, "Password must be 8–128 characters.");
  return value;
}

export function tokenSessionId(token: string): string {
  // This only extracts a claim. Always call Supabase getUser(token) BEFORE using it.
  const data = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
  assert(typeof data.session_id === "string" && /^[a-f0-9-]{36}$/i.test(data.session_id), "Invalid session", 401);
  return data.session_id;
}

export function category(raw: unknown): string | null {
  const value = String(raw ?? "").trim().toLowerCase().replace(/[-_]/g, " ");
  if (!value || /^(main|prime|regular)/.test(value)) return "main";
  if (/^(end|ec$|cutting|e\/c$)/.test(value)) return "end_cutting";
  if (/^(under|over|u\/o|o\/u|uo$|ou$)/.test(value)) return "under_over";
  if (/^miss\s*roll$/.test(value)) return "miss_roll";
  return null;
}

export const gradeKey = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");

export function sizeLabel(i: { width: number; thickness: number; length?: number | null }): string {
  return !i.width && !i.thickness ? "Mixed sizes" : `${i.width} x ${i.thickness}${i.length ? ` x ${i.length}` : ""} mm`;
}
