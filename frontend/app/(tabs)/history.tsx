
import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { fromDMY, toDMY, api, Category, fmtMT, Transaction } from "@/src/api";
import { TxnRow } from "@/src/components/txn-row";
import { DateField } from "@/src/components/date-field";
import { BulkEditEntries, canBulkEditEntry } from "@/src/components/bulk-edit-entries";
import { useDeleteTxn } from "@/src/components/use-delete-txn";
import { usesNativeTabs } from "@/src/navigation";
import { useCan } from "@/src/perms";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

type TxnSummary = Record<string, { count: number; total_mt: number | null }> & {
  transfer_by_destination?: Record<
    string,
    { count: number; total_mt: number }
  >;
};

const CAT_SHORT: Record<Category, string> = { main: "MAIN", end_cutting: "END CUT", under_over: "UNDER/OVER", miss_roll: "MISS ROLL" };
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const TYPES = [
  { key: null, label: "ALL" },
  { key: "production", label: "PRODUCTION" },
  { key: "purchase", label: "PURCHASE" },
  { key: "sale", label: "SALE" },
  { key: "transfer", label: "TRANSFER" },
  { key: "weight_loss", label: "WEIGHT LOSS" },
  { key: "furnace_loss", label: "FURNACE LOSS" },
  { key: "opening", label: "OPENING" },
] as const;

// Latest date first; within each date, smallest size first.
function compareHistoryEntries(a: Transaction, b: Transaction) {
  const dateA = String(a.date || "").slice(0, 10);
  const dateB = String(b.date || "").slice(0, 10);

  const dateCompare = dateB.localeCompare(dateA);
  if (dateCompare !== 0) return dateCompare;

  const sizeCompare = String(a.size_label || "").localeCompare(
    String(b.size_label || ""),
    undefined,
    { numeric: true, sensitivity: "base" }
  );

  if (sizeCompare !== 0) return sizeCompare;

  return String(a.txn_id).localeCompare(String(b.txn_id));
}

function HistoryScreen() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const [type, setType] = useState<string | null>(null);
  const router = useRouter();
  const delTxn = useDeleteTxn();
  const can = useCan();
  const canEdit = can("txn_edit");
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Record<string, Transaction>>({});
  const [editing, setEditing] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [category, setCategory] = useState<Category | null>(null);
  const [selectedGrades, setSelectedGrades] = useState<string[]>([]);
  const [size, setSize] = useState("");

  const validDate = (d: string) => !d || !!fromDMY(d);

  const params = new URLSearchParams({
    ...(validDate(from) && from ? { date_from: fromDMY(from)! } : {}),
    ...(validDate(to) && to ? { date_to: fromDMY(to)! } : {}),
    ...(category ? { category } : {}),
    ...(selectedGrades.length ? { grades: selectedGrades.join(",") } : {}),
    ...(size.trim() ? { q: size.trim() } : {}),
  });

  const filterStr = params.toString();

  useEffect(() => {
    setSelected({});
  }, [filterStr, type]);

  const toggle = (entry: Transaction) => setSelected(previous => {
    if (!canBulkEditEntry(entry)) return previous;

    const next = { ...previous };

    if (next[entry.txn_id]) {
      delete next[entry.txn_id];
    } else if (Object.keys(next).length < 500) {
      next[entry.txn_id] = entry;
    }

    return next;
  });

  const activeCount = [
    validDate(from) && from,
    validDate(to) && to,
    category,
    selectedGrades.length > 0,
    size.trim()
  ].filter(Boolean).length;

  const grades = useQuery({
    queryKey: ["grades"],
    queryFn: () => api<string[]>("/grades")
  });

  const summary = useQuery({
    queryKey: ["transactions", "summary", filterStr],
    queryFn: () => api<TxnSummary>(`/transactions/summary?${filterStr}`),
  });

  const q = useQuery({
    queryKey: ["transactions", type, filterStr],
    queryFn: () =>
      api<Transaction[]>(
        `/transactions?${filterStr}${type ? `&type=${type}` : ""}`
      ),
  });

  // Sort the displayed records without changing the original query data.
  const sortedHistory = useMemo(
    () => [...(q.data ?? [])].sort(compareHistoryEntries),
    [q.data]
  );

  const setRange = (days: number | "month" | null) => {
    if (days === null) {
      setFrom("");
      setTo("");
      return;
    }

    const now = new Date();

    const start =
      days === "month"
        ? new Date(now.getFullYear(), now.getMonth(), 1)
        : new Date(now.getTime() - (days - 1) * 864e5);

    setFrom(toDMY(ymd(start)));
    setTo(toDMY(ymd(now)));
  };

  
    const saveHistory = () => {
    if (typeof window === "undefined") return;

    const esc = (value: unknown) =>
      String(value ?? "").replace(/[&<>"']/g, ch => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      }[ch] as string));

    const typeLabel = (value: string) =>
      value.replace(/_/g, " ").toUpperCase();

    const totalMT = sortedHistory.reduce(
      (sum, entry) => sum + (Number(entry.weight_mt) || 0),
      0
    );

    const filters = [
      from ? `From: ${from}` : "",
      to ? `To: ${to}` : "",
      category ? `Category: ${CAT_SHORT[category]}` : "",
      selectedGrades.length ? `Grades: ${selectedGrades.join(", ")}` : "",
      size.trim() ? `Size: ${size.trim()}` : "",
      type ? `Type: ${typeLabel(type)}` : "Type: ALL",
    ].filter(Boolean).join(" | ");

    const filename =
      `MILLSTOCK_History_${from || "All"}_${to || "All"}`;

    const savePDF = () => {
      const rows = sortedHistory.map(entry => `
        <tr>
          <td>${esc(toDMY(entry.date))}</td>
          <td>${esc(typeLabel(entry.type))}</td>
          <td>${esc(entry.size_label)}</td>
          <td>${esc(entry.grade)}</td>
          <td>${esc(entry.category)}${entry.to_category
            ? " → " + esc(entry.to_category) : ""}</td>
          <td class="num">${esc(fmtMT(Number(entry.weight_mt) || 0))}</td>
          <td class="num">${esc(fmtMT(Number(entry.balance_after) || 0))}</td>
          <td>${esc(entry.note || "")}</td>
          <td>${esc(entry.user_name || "")}</td>
        </tr>
      `).join("");

      const win = window.open("", "_blank");

      if (!win) {
        window.alert("Please allow pop-ups to save the PDF.");
        return;
      }

      win.document.open();
      win.document.write(`
        <!doctype html>
        <html>
        <head>
          <meta charset="utf-8">
          <title>MILLSTOCK History</title>
          <style>
            @page { size: A4 landscape; margin: 12mm; }
            body { font-family: Arial; font-size: 10px; color: #111; }
            h2 { margin-bottom: 6px; }
            table { width: 100%; border-collapse: collapse; }
            th, td {
              border: 1px solid #777;
              padding: 5px;
              text-align: left;
            }
            th { background: #eee; }
            thead { display: table-header-group; }
            tr { page-break-inside: avoid; }
            .num { text-align: right; }
          </style>
        </head>
        <body>
          <h2>MILLSTOCK - HISTORY REPORT</h2>
          <p>${esc(filters)}</p>
          <p><b>Total entries:</b> ${sortedHistory.length}
          &nbsp; | &nbsp;
          <b>Total quantity:</b> ${esc(fmtMT(totalMT))} MT</p>
          <table>
            <thead>
              <tr>
                <th>Date</th><th>Entry type</th><th>Size</th>
                <th>Grade</th><th>Category / Destination</th>
                <th>Quantity MT</th><th>Balance MT</th>
                <th>Note</th><th>Entered by</th>
              </tr>
            </thead>
            <tbody>
              ${rows || '<tr><td colspan="9">No matching entries</td></tr>'}
            </tbody>
          </table>
          <script>
            window.onload = function() {
              window.focus();
              window.print();
            };
          </script>
        </body>
        </html>
      `);
      win.document.close();
    };

    const saveExcel = () => {
      const columns = [
        "Date",
        "Entry Type",
        "Size",
        "Grade",
        "Category",
        "Destination",
        "Quantity MT",
        "Balance After MT",
        "Note",
        "Entered By",
      ];

      const csvCell = (value: unknown) =>
        '"' + String(value ?? "").replace(/"/g, '""') + '"';

      const records = sortedHistory.map(entry => [
        toDMY(entry.date),
        typeLabel(entry.type),
        entry.size_label,
        entry.grade,
        entry.category,
        entry.to_category || "",
        Number(entry.weight_mt) || 0,
        Number(entry.balance_after) || 0,
        entry.note || "",
        entry.user_name || "",
      ]);

      const csv = [
        columns,
        ...records,
        [],
        ["Total entries", sortedHistory.length],
        ["Total quantity MT", totalMT.toFixed(3)],
        ["Filters", filters],
      ].map(row => row.map(csvCell).join(",")).join("\r\n");

      const blob = new Blob(
        ["\uFEFF" + csv],
        { type: "text/csv;charset=utf-8;" }
      );

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");

      link.href = url;
      link.download = filename + ".csv";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      setTimeout(() => URL.revokeObjectURL(url), 1500);
    };

    const menu = window.open("", "MILLSTOCK_SAVE_OPTIONS", "width=380,height=300");

    if (!menu) {
      window.alert("Please allow pop-ups to open Save Options.");
      return;
    }

    menu.document.open();
    menu.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>MILLSTOCK Save Options</title>
        <style>
          body {
            font-family: Arial;
            text-align: center;
            padding: 25px;
            background: #f5f5f5;
          }
          button {
            display: block;
            width: 100%;
            padding: 13px;
            margin: 12px 0;
            font-size: 15px;
            font-weight: bold;
            cursor: pointer;
          }
        </style>
      </head>
      <body>
        <h3>MILLSTOCK HISTORY</h3>
        <button onclick="window.opener.millstockSavePDF(); window.close();">
          SAVE AS PDF
        </button>
        <button onclick="window.opener.millstockSaveExcel(); window.close();">
          SAVE AS EXCEL
        </button>
        <button onclick="window.close()">
          CANCEL
        </button>
      </body>
      </html>
    `);
    menu.document.close();

    (window as any).millstockSavePDF = savePDF;
    (window as any).millstockSaveExcel = saveExcel;
      
  };

  const clearAll = () => {
    setRange(null);
    setCategory(null);
    setSelectedGrades([]);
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
            style={[
              styles.filterBtn,
              (showFilters || activeCount > 0) && styles.filterBtnActive
            ]}
            hitSlop={6}
          >
            <MaterialDesignIcons
              name="filter-variant"
              size={18}
              color={
                showFilters || activeCount > 0
                  ? colors.surface
                  : colors.onSurface
              }
            />

            <Text
              style={[
                styles.filterBtnText,
                (showFilters || activeCount > 0) && {
                  color: colors.surface
                }
              ]}
            >
              FILTER{activeCount ? ` (${activeCount})` : ""}
            </Text>
          </Pressable>

                   <Pressable
            testID="history-save"
            onPress={saveHistory}
            style={[styles.filterBtn, { marginLeft: 8 }]}
            hitSlop={6}
            disabled={q.isLoading || q.isError}
          >
            <MaterialDesignIcons
              name="content-save-outline"
              size={18}
              color={colors.onSurface}
            />
            <Text style={styles.filterBtnText}>SAVE</Text>
          </Pressable> 
         

        </View>

        {canEdit && (
          <View style={styles.selectionBar}>
            <Pressable
              testID="history-select-toggle"
              style={[styles.quick, styles.selectionButton]}
              onPress={() => {
                setSelecting(!selecting);
                setSelected({});
              }}
            >
              <Text style={styles.quickText}>
                {selecting ? "CANCEL SELECTION" : "SELECT ENTRIES"}
              </Text>
            </Pressable>

            {selecting && (
              <>
                <Text style={styles.selectionText}>
                  {Object.keys(selected).length} selected
                </Text>

                <Pressable
                  style={[styles.quick, styles.selectionButton]}
                  testID="history-bulk-edit"
                  disabled={!Object.keys(selected).length}
                  onPress={() => setEditing(true)}
                >
                  <Text
                    style={[
                      styles.quickText,
                      !Object.keys(selected).length && { opacity: 0.4 }
                    ]}
                  >
                    EDIT SELECTED
                  </Text>
                </Pressable>
              </>
            )}
          </View>
        )}

        {selecting && (
          <Text style={styles.selectionHint}>
            Select up to 500 Production, Purchase or Sale entries.
            Changing filters clears the selection.
          </Text>
        )}

        {showFilters && (
          <View style={styles.panel} testID="history-filter-panel">
            <View style={styles.dateRow}>
              <DateField
                label="FROM"
                testID="history-filter-from"
                value={from}
                onChangeText={setFrom}
                compact
                invalid={!validDate(from)}
              />

              <DateField
                label="TO"
                testID="history-filter-to"
                value={to}
                onChangeText={setTo}
                compact
                invalid={!validDate(to)}
              />
            </View>

            <View style={styles.panelRow}>
              {([
                ["TODAY", 1],
                ["7 DAYS", 7],
                ["THIS MONTH", "month"],
                ["ALL DATES", null]
              ] as const).map(([l, d]) => (
                <Pressable
                  key={l}
                  testID={`history-range-${l.toLowerCase().replace(" ", "-")}`}
                  onPress={() => setRange(d)}
                  style={styles.quick}
                >
                  <Text style={styles.quickText}>{l}</Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.panelRow}>
              {(
                [null, "main", "end_cutting", "under_over", "miss_roll"] as
                  (Category | null)[]
              ).map((c) => (
                <Pressable
                  key={c ?? "all"}
                  testID={`history-cat-${c ?? "all"}`}
                  onPress={() => setCategory(c)}
                  style={[
                    styles.quick,
                    category === c && styles.quickActive
                  ]}
                >
                  <Text
                    style={[
                      styles.quickText,
                      category === c && { color: colors.surface }
                    ]}
                    numberOfLines={1}
                  >
                    {c ? CAT_SHORT[c] : "ALL CAT."}
                  </Text>
                </Pressable>
              ))}
            </View>

            <TextInput
              testID="history-filter-size"
              value={size}
              onChangeText={setSize}
              placeholder="Width: 125, >125, <=125 or 125x8"
              placeholderTextColor={colors.muted}
              style={[styles.input, styles.sizeInput]}
              autoCapitalize="none"
            />

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ flexGrow: 0 }}
              contentContainerStyle={{ gap: spacing.sm }}
              keyboardShouldPersistTaps="handled"
            >
              <Pressable
                key="all"
                testID="history-grade-all"
                onPress={() => setSelectedGrades([])}
                style={[
                  styles.chip,
                  selectedGrades.length === 0 && styles.chipActive
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    selectedGrades.length === 0 && styles.chipTextActive
                  ]}
                >
                  ALL GRADES
                </Text>
              </Pressable>
              {(grades.data ?? []).map((g) => {
                const active = selectedGrades.includes(g);
                return (
                  <Pressable
                    key={g}
                    testID={`history-grade-${g}`}
                    onPress={() => setSelectedGrades(previous =>
                      previous.includes(g)
                        ? previous.filter(value => value !== g)
                        : [...previous, g]
                    )}
                    style={[
                      styles.chip,
                      active && styles.chipActive
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        active && styles.chipTextActive
                      ]}
                    >
                      {g}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {activeCount > 0 && (
              <Pressable
                testID="history-filter-clear"
                onPress={clearAll}
                hitSlop={8}
              >
                <Text style={styles.clear}>CLEAR ALL FILTERS</Text>
              </Pressable>
            )}
          </View>
        )}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.chipRow}
          contentContainerStyle={styles.chipRowContent}
        >
          {TYPES.map((t) => {
            const active = t.key === type;
            const s = summary.data?.[t.key ?? "all"];

            return (
              <Pressable
                key={t.label}
                testID={`history-filter-${t.label.toLowerCase()}`}
                onPress={() => setType(t.key)}
                style={[
                  styles.chip,
                  styles.totChip,
                  active && styles.chipActive
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    active && styles.chipTextActive
                  ]}
                >
                  {t.label}
                </Text>

                <Text
                  style={[
                    styles.chipTot,
                    active && styles.chipTextActive
                  ]}
                  testID={`history-total-${t.label.toLowerCase()}`}
                >
                  {s
                    ? (
                        s.total_mt === null
                          ? `${s.count} entries`
                          : `${fmtMT(s.total_mt)} MT · ${s.count}`
                      )
                    : "…"}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
                {type === "transfer" && (
          <View style={styles.transferSummary}>
            <Text style={styles.transferSummaryTitle}>
              TRANSFER DESTINATION TOTALS
            </Text>

            <View style={styles.transferTotalsRow}>
              {Object.entries(
                summary.data?.transfer_by_destination ?? {}
              ).map(([destination, value]) => (
                <View
                  key={destination}
                  style={styles.transferTotalCard}
                >
                  <Text style={styles.transferTotalLabel}>
                    {destination === "end_cutting"
                      ? "END CUTTING"
                      : destination === "under_over"
                      ? "UNDER/OVER"
                      : destination === "main"
                      ? "MAIN"
                      : destination.toUpperCase().replace(/_/g, " ")}
                  </Text>

                  <Text style={styles.transferTotalValue}>
                    {fmtMT(value.total_mt)} MT
                  </Text>

                  <Text style={styles.transferTotalCount}>
                    {value.count} entries
                  </Text>
                </View>
              ))}

              {Object.keys(
                summary.data?.transfer_by_destination ?? {}
              ).length === 0 && (
                <Text style={styles.transferNoData}>
                  No transfer totals for these filters
                </Text>
              )}
            </View>
          </View>
        )}
      </View>

      {q.isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.brand} size="large" />
        </View>
      ) : q.isError ? (
        <View style={styles.center}>
          <Text style={styles.emptyText}>
            {(q.error as Error).message}
          </Text>

          <Pressable
            testID="history-retry-button"
            style={styles.outlineBtn}
            onPress={() => q.refetch()}
          >
            <Text style={styles.outlineBtnText}>RETRY</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          testID="history-list"
          data={sortedHistory}
          keyExtractor={(t) => t.txn_id}
          renderItem={({ item }) => (
            <View style={styles.selectionRow}>
              {selecting && (
                <Pressable
                  disabled={!canBulkEditEntry(item)}
                  onPress={() => toggle(item)}
                  accessibilityRole="checkbox"
                  accessibilityLabel={`Select ${item.type} ${item.size_label} on ${toDMY(item.date)}`}
                  accessibilityState={{
                    checked: !!selected[item.txn_id],
                    disabled: !canBulkEditEntry(item)
                  }}
                  testID={`history-select-${item.txn_id}`}
                  style={styles.checkbox}
                >
                  <MaterialDesignIcons
                    name={
                      selected[item.txn_id]
                        ? "checkbox-marked"
                        : "checkbox-blank-outline"
                    }
                    size={24}
                    color={
                      canBulkEditEntry(item)
                        ? colors.onSurface
                        : colors.borderStrong
                    }
                  />
                </Pressable>
              )}

              <View style={{ flex: 1 }}>
                <TxnRow
                  t={item}
                  onSelect={
                    selecting && canBulkEditEntry(item)
                      ? () => toggle(item)
                      : undefined
                  }
                  onEdit={
                    !selecting && canEdit
                      ? () => router.push(`/txn/${item.txn_id}`)
                      : undefined
                  }
                  onDelete={
                    !selecting && canEdit
                      ? () => delTxn.ask(item)
                      : undefined
                  }
                />
              </View>
            </View>
          )}
          contentContainerStyle={{
            paddingBottom: bottomChrome + spacing.lg
          }}
          refreshControl={
            <RefreshControl
              refreshing={q.isRefetching}
              onRefresh={() => {
                q.refetch();
              }}
              tintColor={colors.brand}
            />
          }
          ListEmptyComponent={
            <View style={styles.empty} testID="history-empty">
              <MaterialDesignIcons
                name="clipboard-text-clock-outline"
                size={56}
                color={colors.borderStrong}
              />

              <Text style={styles.emptyTitle}>
                {activeCount
                  ? "No entries match these filters"
                  : "No transactions yet"}
              </Text>
            </View>
          }
        />
      )}

      {delTxn.sheet}

      {editing && (
        <BulkEditEntries
          entries={Object.values(selected)}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setSelecting(false);
            setSelected({});
          }}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  selectionBar: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    alignItems: "center"
  },
  selectionText: { color: c.onSurface, fontSize: font.sm },
  selectionButton: { minWidth: 110, minHeight: 44 },
  selectionHint: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    color: c.muted,
    fontSize: font.sm
  },
  selectionRow: { flexDirection: "row" },
  checkbox: {
    width: 44,
    justifyContent: "center",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor: c.border
  },
  header: { borderBottomWidth: 2, borderBottomColor: c.onSurface },
  title: {
    fontSize: 32,
    fontWeight: "900",
    color: c.onSurface,
    letterSpacing: -1
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.lg
  },
  filterBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 36,
    paddingHorizontal: spacing.md,
    borderWidth: 1.5,
    borderColor: c.onSurface
  },
  filterBtnActive: { backgroundColor: c.onSurface },
  filterBtnText: {
    fontSize: 11,
    fontWeight: "900",
    color: c.onSurface,
    letterSpacing: 0.5
  },
  panel: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    gap: spacing.sm
  },
  panelRow: { flexDirection: "row", gap: spacing.sm },
  dateRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm
  },
  input: {
    flex: 1,
    minWidth: 0,
    height: 44,
    borderWidth: 2,
    borderColor: c.onSurface,
    paddingHorizontal: spacing.sm,
    fontSize: font.base,
    color: c.onSurface
  },
  inputBad: { borderColor: c.error },
  sizeInput: {
    flex: 0,
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: "auto",
    height: 44,
    minHeight: 44
  },
  quick: {
    flex: 1,
    height: 36,
    borderWidth: 1.5,
    borderColor: c.borderStrong,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 2
  },
  quickActive: {
    backgroundColor: c.onSurface,
    borderColor: c.onSurface
  },
  quickText: {
    fontSize: 10,
    fontWeight: "900",
    color: c.onSurfaceTertiary,
    letterSpacing: 0.3
  },
  clear: {
    fontSize: 11,
    fontWeight: "900",
    color: c.error,
    letterSpacing: 1
  },
  totChip: { height: 44, alignItems: "flex-start" },
  chipTot: {
    fontSize: 10,
    fontWeight: "700",
    color: c.muted,
    marginTop: 1
  },
  chipRow: { height: 60, flexGrow: 0 },
  chipRowContent: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    alignItems: "center"
  },
  chip: {
    height: 36,
    flexShrink: 0,
    paddingHorizontal: spacing.md,
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: c.borderStrong
  },
  chipActive: {
    borderColor: c.onSurface,
    backgroundColor: c.onSurface
  },
  chipText: {
    fontSize: font.sm,
    fontWeight: "800",
    color: c.onSurfaceTertiary,
    letterSpacing: 0.5
  },
  chipTextActive: { color: c.surface },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.md,
    padding: spacing.xl
  },
  empty: {
    alignItems: "center",
    padding: spacing.xxl,
    gap: spacing.sm
  },
  emptyTitle: {
    fontSize: font.lg,
    fontWeight: "800",
    color: c.onSurface
  },
  emptyText: {
    fontSize: font.base,
    color: c.muted,
    textAlign: "center"
  },
  outlineBtn: {
    borderWidth: 2,
    borderColor: c.onSurface,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md
  },
  outlineBtnText: { fontWeight: "800", color: c.onSurface },
    transferSummary: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    borderTopWidth: 1,
    borderTopColor: c.border
  },
  transferSummaryTitle: {
    fontSize: 12,
    fontWeight: "900",
    color: c.onSurface,
    letterSpacing: 0.7,
    marginBottom: spacing.sm
  },
  transferTotalsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm
  },
  transferTotalCard: {
    minWidth: 125,
    borderWidth: 1,
    borderColor: c.borderStrong,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm
  },
  transferTotalLabel: {
    fontSize: 10,
    fontWeight: "900",
    color: c.onSurfaceTertiary
  },
  transferTotalValue: {
    fontSize: 16,
    fontWeight: "900",
    color: c.onSurface,
    marginTop: 3
  },
  transferTotalCount: {
    fontSize: 10,
    color: c.muted,
    marginTop: 2
  },
  transferNoData: {
    fontSize: font.sm,
    color: c.muted
  },
}));

export default HistoryScreen;

