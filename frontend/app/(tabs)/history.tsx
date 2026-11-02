import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { fromDMY, toDMY, api, Category, fmtMT, Transaction } from "@/src/api";
import { TxnRow } from "@/src/components/txn-row";
import { useDeleteTxn } from "@/src/components/use-delete-txn";
import { usesNativeTabs } from "@/src/navigation";
import { useCan } from "@/src/perms";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

type TxnSummary = Record<string, { count: number; total_mt: number | null }>;
const CAT_SHORT: Record<Category, string> = { main: "MAIN", end_cutting: "END CUT", under_over: "UNDER/OVER" };
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const TYPES = [
  { key: null, label: "ALL" },
  { key: "production", label: "PRODUCTION" },
  { key: "purchase", label: "PURCHASE" },
  { key: "sale", label: "SALE" },
  { key: "transfer", label: "TRANSFER" },
  { key: "opening", label: "OPENING" },
] as const;

export default function HistoryScreen() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const [type, setType] = useState<string | null>(null);
  const router = useRouter();
  const delTxn = useDeleteTxn();
  const can = useCan();
  const canEdit = can("txn_edit");
  const [showFilters, setShowFilters] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [category, setCategory] = useState<Category | null>(null);
  const [grade, setGrade] = useState<string | null>(null);
  const [size, setSize] = useState("");
  const validDate = (d: string) => !d || !!fromDMY(d);
  const params = new URLSearchParams({
    ...(validDate(from) && from ? { date_from: fromDMY(from)! } : {}),
    ...(validDate(to) && to ? { date_to: fromDMY(to)! } : {}),
    ...(category ? { category } : {}),
    ...(grade ? { grade } : {}),
    ...(size.trim() ? { q: size.trim() } : {}),
  });
  const filterStr = params.toString();
  const activeCount = [validDate(from) && from, validDate(to) && to, category, grade, size.trim()].filter(Boolean).length;
  const grades = useQuery({ queryKey: ["grades"], queryFn: () => api<string[]>("/grades") });
  const summary = useQuery({
    queryKey: ["transactions", "summary", filterStr],
    queryFn: () => api<TxnSummary>(`/transactions/summary?${filterStr}`),
  });
  const q = useQuery({
    queryKey: ["transactions", type, filterStr],
    queryFn: () => api<Transaction[]>(`/transactions?${filterStr}${type ? `&type=${type}` : ""}`),
  });
  const setRange = (days: number | "month" | null) => {
    if (days === null) {
      setFrom("");
      setTo("");
      return;
    }
    const now = new Date();
    const start = days === "month" ? new Date(now.getFullYear(), now.getMonth(), 1) : new Date(now.getTime() - (days - 1) * 864e5);
    setFrom(toDMY(ymd(start)));
    setTo(toDMY(ymd(now)));
  };
  const clearAll = () => {
    setRange(null);
    setCategory(null);
    setGrade(null);
    setSize("");
  };

  return (
    <View style={styles.root} testID="history-screen">
      <View style={[styles.header, { paddingTop: insets.top + spacing.md }]}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>HISTORY</Text>
          <Pressable
            testID="history-filter-toggle"
            onPress={() => setShowFilters((v) => !v)}
            style={[styles.filterBtn, (showFilters || activeCount > 0) && styles.filterBtnActive]}
            hitSlop={6}
          >
            <MaterialDesignIcons name="filter-variant" size={18} color={showFilters || activeCount > 0 ? colors.surface : colors.onSurface} />
            <Text style={[styles.filterBtnText, (showFilters || activeCount > 0) && { color: colors.surface }]}>
              FILTER{activeCount ? ` (${activeCount})` : ""}
            </Text>
          </Pressable>
        </View>
        {showFilters && (
          <View style={styles.panel} testID="history-filter-panel">
            <View style={styles.panelRow}>
              <TextInput testID="history-filter-from" value={from} onChangeText={setFrom} placeholder="From DD-MM-YYYY" placeholderTextColor={colors.muted} style={[styles.input, !validDate(from) && styles.inputBad]} autoCapitalize="none" />
              <TextInput testID="history-filter-to" value={to} onChangeText={setTo} placeholder="To DD-MM-YYYY" placeholderTextColor={colors.muted} style={[styles.input, !validDate(to) && styles.inputBad]} autoCapitalize="none" />
            </View>
            <View style={styles.panelRow}>
              {([["TODAY", 1], ["7 DAYS", 7], ["THIS MONTH", "month"], ["ALL DATES", null]] as const).map(([l, d]) => (
                <Pressable key={l} testID={`history-range-${l.toLowerCase().replace(" ", "-")}`} onPress={() => setRange(d)} style={styles.quick}>
                  <Text style={styles.quickText}>{l}</Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.panelRow}>
              {([null, "main", "end_cutting", "under_over"] as (Category | null)[]).map((c) => (
                <Pressable key={c ?? "all"} testID={`history-cat-${c ?? "all"}`} onPress={() => setCategory(c)} style={[styles.quick, category === c && styles.quickActive]}>
                  <Text style={[styles.quickText, category === c && { color: colors.surface }]} numberOfLines={1}>
                    {c ? CAT_SHORT[c] : "ALL CAT."}
                  </Text>
                </Pressable>
              ))}
            </View>
            <TextInput testID="history-filter-size" value={size} onChangeText={setSize} placeholder="Size e.g. 1250x8" placeholderTextColor={colors.muted} style={[styles.input, styles.sizeInput]} autoCapitalize="none" />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: spacing.sm }} keyboardShouldPersistTaps="handled">
              {[null, ...(grades.data ?? [])].map((g) => (
                <Pressable key={g ?? "all"} testID={`history-grade-${g ?? "all"}`} onPress={() => setGrade(g)} style={[styles.chip, grade === g && styles.chipActive]}>
                  <Text style={[styles.chipText, grade === g && styles.chipTextActive]}>{g ?? "ALL GRADES"}</Text>
                </Pressable>
              ))}
            </ScrollView>
            {activeCount > 0 && (
              <Pressable testID="history-filter-clear" onPress={clearAll} hitSlop={8}>
                <Text style={styles.clear}>CLEAR ALL FILTERS</Text>
              </Pressable>
            )}
          </View>
        )}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow} contentContainerStyle={styles.chipRowContent}>
          {TYPES.map((t) => {
            const active = t.key === type;
            const s = summary.data?.[t.key ?? "all"];
            return (
              <Pressable
                key={t.label}
                testID={`history-filter-${t.label.toLowerCase()}`}
                onPress={() => setType(t.key)}
                style={[styles.chip, styles.totChip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{t.label}</Text>
                <Text style={[styles.chipTot, active && styles.chipTextActive]} testID={`history-total-${t.label.toLowerCase()}`}>
                  {s ? (s.total_mt === null ? `${s.count} entries` : `${fmtMT(s.total_mt)} MT · ${s.count}`) : "…"}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
      {q.isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.brand} size="large" />
        </View>
      ) : q.isError ? (
        <View style={styles.center}>
          <Text style={styles.emptyText}>{(q.error as Error).message}</Text>
          <Pressable testID="history-retry-button" style={styles.outlineBtn} onPress={() => q.refetch()}>
            <Text style={styles.outlineBtnText}>RETRY</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          testID="history-list"
          data={q.data}
          keyExtractor={(t) => t.txn_id}
          renderItem={({ item }) => (
            <TxnRow
              t={item}
              onEdit={canEdit ? () => router.push(`/txn/${item.txn_id}`) : undefined}
              onDelete={canEdit ? () => delTxn.ask(item) : undefined}
            />
          )}
          contentContainerStyle={{ paddingBottom: bottomChrome + spacing.lg }}
          refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { q.refetch(); }} tintColor={colors.brand} />}
          ListEmptyComponent={
            <View style={styles.empty} testID="history-empty">
              <MaterialDesignIcons name="clipboard-text-clock-outline" size={56} color={colors.borderStrong} />
              <Text style={styles.emptyTitle}>{activeCount ? "No entries match these filters" : "No transactions yet"}</Text>
            </View>
          }
        />
      )}
      {delTxn.sheet}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  header: { borderBottomWidth: 2, borderBottomColor: c.onSurface },
  title: { fontSize: 32, fontWeight: "900", color: c.onSurface, letterSpacing: -1 },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.lg },
  filterBtn: { flexDirection: "row", alignItems: "center", gap: 4, height: 36, paddingHorizontal: spacing.md, borderWidth: 1.5, borderColor: c.onSurface },
  filterBtnActive: { backgroundColor: c.onSurface },
  filterBtnText: { fontSize: 11, fontWeight: "900", color: c.onSurface, letterSpacing: 0.5 },
  panel: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.sm },
  panelRow: { flexDirection: "row", gap: spacing.sm },
  input: { flex: 1, minWidth: 0, height: 44, borderWidth: 2, borderColor: c.onSurface, paddingHorizontal: spacing.sm, fontSize: font.base, color: c.onSurface },
  inputBad: { borderColor: c.error },
  sizeInput: { flex: 0, flexGrow: 0, flexShrink: 0, flexBasis: "auto", height: 44, minHeight: 44 },
  quick: { flex: 1, height: 36, borderWidth: 1.5, borderColor: c.borderStrong, alignItems: "center", justifyContent: "center", paddingHorizontal: 2 },
  quickActive: { backgroundColor: c.onSurface, borderColor: c.onSurface },
  quickText: { fontSize: 10, fontWeight: "900", color: c.onSurfaceTertiary, letterSpacing: 0.3 },
  clear: { fontSize: 11, fontWeight: "900", color: c.error, letterSpacing: 1 },
  totChip: { height: 44, alignItems: "flex-start" },
  chipTot: { fontSize: 10, fontWeight: "700", color: c.muted, marginTop: 1 },
  chipRow: { height: 60, flexGrow: 0 },
  chipRowContent: { gap: spacing.sm, paddingHorizontal: spacing.lg, alignItems: "center" },
  chip: { height: 36, flexShrink: 0, paddingHorizontal: spacing.md, justifyContent: "center", borderWidth: 1.5, borderColor: c.borderStrong },
  chipActive: { borderColor: c.onSurface, backgroundColor: c.onSurface },
  chipText: { fontSize: font.sm, fontWeight: "800", color: c.onSurfaceTertiary, letterSpacing: 0.5 },
  chipTextActive: { color: c.surface },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md, padding: spacing.xl },
  empty: { alignItems: "center", padding: spacing.xxl, gap: spacing.sm },
  emptyTitle: { fontSize: font.lg, fontWeight: "800", color: c.onSurface },
  emptyText: { fontSize: font.base, color: c.muted, textAlign: "center" },
  outlineBtn: { borderWidth: 2, borderColor: c.onSurface, paddingHorizontal: spacing.xl, paddingVertical: spacing.md },
  outlineBtnText: { fontWeight: "800", color: c.onSurface },
}));
