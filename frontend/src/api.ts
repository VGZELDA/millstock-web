export const API_BASE = (process.env.EXPO_PUBLIC_BACKEND_URL ?? "").replace(/\/$/, "") + "/api";

let token: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setApiToken(t: string | null) {
  token = t;
}
export function getApiToken() {
  return token;
}
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string, public data?: any) {
    super(message);
    this.status = status;
  }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: any; signal?: AbortSignal } = {}): Promise<T> {
  const res = await fetch(API_BASE + path, {
    method: opts.method ?? "GET",
    signal: opts.signal,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    let payload: any;
    try {
      const data = await res.json();
      payload = data;
      if (typeof data.detail === "string") msg = data.detail;
      else if (Array.isArray(data.detail)) msg = data.detail.map((d: any) => d.msg).join(", ");
    } catch {}
    if (res.status === 401 && path !== "/auth/session" && path !== "/auth/login") onUnauthorized?.();
    throw new ApiError(res.status, msg, payload);
  }
  return res.json();
}

export type Category = "main" | "end_cutting" | "under_over" | "miss_roll";

export const CATEGORY_LABELS: Record<Category, string> = {
  main: "Main",
  end_cutting: "End Cutting",
  under_over: "Under/Over Size",
  miss_roll: "Miss Roll",
};

export type StockItem = {
  item_id: string;
  thickness: number;
  width: number;
  length?: number | null;
  grade: string;
  category: Category;
  weight_mt: number;
  created_at: string;
  updated_at: string;
};

export type MergeStockRequest = {
  item_ids: string[];
  target_item_id: string;
  expected_updated_at: Record<string, string>;
};

export type MergeStockResult = {
  merge_id: string;
  merged_items: number;
  removed_items: number;
  merged_weight_mt: number;
  total_mt: number;
  target: StockItem;
};

export type Transaction = {
  txn_id: string;
  item_id: string;
  type: "production" | "purchase" | "sale" | "transfer" | "opening" | "weight_loss";
  weight_mt: number;
  date: string;
  size_label: string;
  grade: string;
  category: Category;
  to_category?: Category | null;
  balance_after: number;
  note?: string | null;
  user_name: string;
  created_at: string;
};

export type Summary = {
  totals: Record<Category, number>;
  counts: Record<Category, number>;
  grand_total: number;
  production_today: number;
  purchase_today: number;
  sale_today: number;
};

const n = (x: number) => String(x);
export function sizeLabel(i: Pick<StockItem, "thickness" | "width" | "length">) {
  if (!i.width && !i.thickness) return "Mixed sizes";
  return `${n(i.width)} x ${n(i.thickness)}${i.length ? ` x ${n(i.length)}` : ""} mm`;
}
/** Grade identity ignoring case, spaces and special characters (EN-31 == en 31 == EN31). */
export const gradeKey = (g: string) => g.toUpperCase().replace(/[^A-Z0-9]/g, "");

export function fmtMT(x: number) {
  return x.toFixed(3);
}

/** "2026-10-27" → "27-10-2026" (display / input format). */
export function toDMY(iso: string | null | undefined) {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : (iso ?? "");
}

/** Accepts DD-MM-YYYY (also . or / separators); returns ISO "YYYY-MM-DD" or null if not a real date. */
export function fromDMY(s: string): string | null {
  const m = s.trim().match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{4})$/);
  if (!m) return null;
  const [d, mo, y] = [+m[1], +m[2], +m[3]];
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export type HistoricalStockRow = {
  item_id: string;
  width: number;
  thickness: number;
  length: number | null;
  size_label: string;
  grade: string;
  category: Category;
  opening_mt: number;
  production_mt: number;
  purchase_mt: number;
  sale_mt: number;
  transfer_net_mt: number;
  weight_loss_mt: number;
  closing_mt: number;
  current_mt: number;
};

export type HistoricalStockReport = {
  date_from: string;
  date_to: string;
  rows: HistoricalStockRow[];
  ledger_reconciled: boolean;
  unreconciled_item_count: number;
  current_stock_mt: number;
  ledger_note: string;
};
