import { User } from "@/src/auth";

const has = (u: User, p: string) => u.role === "admin" || u.perms.includes(p);

/** Stock tab shows the list (view_stock) or an entry home (entry / product / import permissions). */
export const canSeeStockTab = (u: User) =>
  ["view_stock", "production", "purchase", "sale", "products_edit", "opening_import"].some((p) => has(u, p));

export function homeRoute(u: User | null) {
  if (!u) return "/login" as const;
  if (u.must_change_password) return "/change-password" as const;
  if (canSeeStockTab(u)) return "/(tabs)/stock" as const;
  if (has(u, "view_history")) return "/(tabs)/history" as const;
  return "/(tabs)/profile" as const;
}
