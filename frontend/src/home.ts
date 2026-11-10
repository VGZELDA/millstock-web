import type { User } from "@/src/auth";

const has = (u: User, p: string) => u.role === "admin" || u.perms.includes(p);

export const canSeeStockTab = (u: User) => has(u, "view_stock");
export const canSeeAddTab = (u: User) =>
  ["production", "purchase", "sale", "products_edit", "opening_import"].some((p) => has(u, p));

export function homeRoute(u: User | null) {
  if (!u) return "/login" as const;
  if (u.must_change_password) return "/change-password" as const;
  if (canSeeStockTab(u)) return "/(tabs)/stock" as const;
  if (canSeeAddTab(u)) return "/(tabs)/add" as const;
  if (has(u, "view_history")) return "/(tabs)/history" as const;
  return "/(tabs)/profile" as const;
}
