import { useAuth } from "@/src/auth";

export type Perm =
  | "view_stock"
  | "export_pdf"
  | "view_history"
  | "production"
  | "purchase"
  | "sale"
  | "transfer"
  | "products_edit"
  | "products_delete"
  | "opening_import"
  | "txn_edit";

export const PERM_GROUPS: { title: string; perms: { key: Perm; label: string; desc: string }[] }[] = [
  {
    title: "SEE",
    perms: [
      { key: "view_stock", label: "View stock", desc: "Stock screen, balances, totals and item details" },
      { key: "export_pdf", label: "Export stock Excel", desc: "Make and share the one-page stock Excel sheet" },
      { key: "view_history", label: "View history", desc: "History screen, filters and totals" },
    ],
  },
  {
    title: "ENTER",
    perms: [
      { key: "production", label: "Production entry", desc: "Add production — one or multiple rows" },
      { key: "purchase", label: "Purchase entry", desc: "Add purchases — one or multiple rows" },
      { key: "sale", label: "Sales / dispatch entry", desc: "Add sales — one or multiple rows, incl. move remaining after sale" },
      { key: "transfer", label: "Transfers", desc: "Move stock to/from End Cutting and Under/Over" },
    ],
  },
  {
    title: "MANAGE",
    perms: [
      { key: "products_edit", label: "Add & edit products", desc: "Create sizes/grades, edit an item's size or grade" },
      { key: "products_delete", label: "Delete products", desc: "Remove stock items; with Add & edit products, also merge items" },
      { key: "opening_import", label: "Opening stock import", desc: "Import from Excel/CSV or photo" },
      { key: "txn_edit", label: "Edit & delete past entries", desc: "Amend or delete entries in History" },
    ],
  },
];

export const PERM_LABEL = Object.fromEntries(PERM_GROUPS.flatMap((g) => g.perms.map((p) => [p.key, p.label]))) as Record<Perm, string>;

export const PERM_DEPS: Partial<Record<Perm, Perm>> = {
  export_pdf: "view_stock",
  transfer: "view_stock",
  products_delete: "view_stock",
  txn_edit: "view_history",
};

export const ENTRY_PERMS = ["production", "purchase", "sale"] as const;

export type StaffUser = {
  user_id: string;
  name: string;
  phone: string;
  status: "pending" | "approved";
  perms: Perm[];
  created_at: string;
};

// Most telling permissions first (entries before "see").
const SUMMARY_ORDER: Perm[] = [3, 4, 5, 6, 7, 8, 9, 10, 0, 1, 2].map((i) => PERM_GROUPS.flatMap((g) => g.perms.map((p) => p.key))[i]);
export const permSummary = (perms: Perm[]) =>
  SUMMARY_ORDER.filter((p) => perms.includes(p))
    .map((p) => PERM_LABEL[p].replace(" entry", "").replace("Sales / dispatch", "Sales"))
    .join(", ");

/** Toggle a permission, ticking what it needs / unticking what depends on it. */
export function togglePerm(set: Perm[], p: Perm): Perm[] {
  const s = new Set(set);
  if (s.has(p)) {
    s.delete(p);
    (Object.keys(PERM_DEPS) as Perm[]).forEach((k) => PERM_DEPS[k] === p && s.delete(k));
  } else {
    s.add(p);
    const dep = PERM_DEPS[p];
    if (dep) s.add(dep);
  }
  return [...s];
}

export function useCan() {
  const { user } = useAuth();
  return (p: Perm) => !!user && (user.role === "admin" || user.perms.includes(p));
}
