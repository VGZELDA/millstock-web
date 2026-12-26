
import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system/legacy";

import {
  api,
  API_BASE,
  getApiToken,
  fromDMY,
  toDMY,
  CATEGORY_LABELS,
  type Category,
  type HistoricalStockReport,
  type HistoricalStockRow,
  fmtMT,
} from "@/src/api";
import { useTheme, spacing, font } from "@/src/theme";

const START_DATE = "27-10-2026";

const todayDMY = () => {
  const d = new Date();
  return toDMY(
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
  );
};

const categories: Category[] = [
  "main",
  "end_cutting",
  "under_over",
  "miss_roll",
];

const num = (v: number) => fmtMT(Number(v || 0));

function htmlEscape(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function ReportScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  const [from, setFrom] = useState(START_DATE);
  const [to, setTo] = useState(todayDMY());
  const [appliedFrom, setAppliedFrom] = useState("2026-10-27");
  const [appliedTo, setAppliedTo] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });

  const validFrom = fromDMY(from);
  const validTo = fromDMY(to);
  const validRange = !!validFrom && !!validTo && validFrom <= validTo;

  const reportQuery = useQuery({
    queryKey: ["historical-stock-report", appliedFrom, appliedTo],
    queryFn: () =>
      api<HistoricalStockReport>(
        `/stock/report?date_from=${appliedFrom}&date_to=${appliedTo}`
      ),
  });

  const report = reportQuery.data;
  const rows = report?.rows ?? [];

  const totals = useMemo(() => {
    const result: Record<Category, number> = {
      main: 0,
      end_cutting: 0,
      under_over: 0,
      miss_roll: 0,
    };

    for (const row of rows) {
      result[row.category] += Number(row.closing_mt || 0);
    }

    return result;
  }, [rows]);

  const grandTotal = categories.reduce((sum, c) => sum + totals[c], 0);

  const applyRange = () => {
    if (!validRange) {
      Alert.alert(
        "Invalid date range",
        "Enter valid dates in DD-MM-YYYY format. The starting date must not be after the ending date."
      );
      return;
    }

    if (validFrom! < "2026-10-27") {
      Alert.alert(
        "Date not available",
        "MILLSTOCK reporting starts from 27-10-2026."
      );
      return;
    }

    setAppliedFrom(validFrom!);
    setAppliedTo(validTo!);
  };

  const setQuickRange = (kind: "today" | "month" | "all") => {
    const now = new Date();
    const end = todayDMY();

    if (kind === "today") {
      setFrom(end);
      setTo(end);
      return;
    }

    if (kind === "month") {
      setFrom(toDMY(
        `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`
      ));
      setTo(end);
      return;
    }

    setFrom(START_DATE);
    setTo(end);
  };

  const exportExcel = async () => {
    if (!report) return;

    try {
      const uri = `${API_BASE}/stock/report.xlsx?date_from=${appliedFrom}&date_to=${appliedTo}`;
      const result = await FileSystem.downloadAsync(uri, `${FileSystem.cacheDirectory}MILLSTOCK_Historical_Report.xlsx`, {
        headers: {
          ...(getApiToken()
            ? { Authorization: `Bearer ${getApiToken()}` }
            : {}),
        },
      });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(result.uri, {
          mimeType:
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          dialogTitle: "Share MILLSTOCK Excel Report",
        });
      } else {
        Alert.alert("Export ready", result.uri);
      }
    } catch (error: any) {
      Alert.alert("Excel export failed", error?.message || "Please try again.");
    }
  };

  const exportPdf = async () => {
    if (!report) return;

    try {
      const bodyRows = rows.map((r) => `
        <tr>
          <td>${htmlEscape(r.size_label)}</td>
          <td>${htmlEscape(r.grade)}</td>
          <td>${htmlEscape(CATEGORY_LABELS[r.category])}</td>
          <td class="n">${num(r.opening_mt)}</td>
          <td class="n">${num(r.production_mt)}</td>
          <td class="n">${num(r.purchase_mt)}</td>
          <td class="n">${num(r.sale_mt)}</td>
          <td class="n">${num(r.transfer_net_mt)}</td>
          <td class="n">${num(r.weight_loss_mt)}</td>
          <td class="n">${num(r.closing_mt)}</td>
        </tr>
      `).join("");

      const categoryRows = categories.map((c) => `
        <tr>
          <td>${htmlEscape(CATEGORY_LABELS[c])}</td>
          <td class="n">${num(totals[c])}</td>
        </tr>
      `).join("");

      const html = `
        <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <style>
            body { font-family: Arial, sans-serif; padding: 18px; color: #111; }
            h1 { font-size: 20px; margin-bottom: 4px; }
            .sub { font-size: 11px; margin-bottom: 14px; }
            .warning { padding: 9px; border: 1px solid #a16207; margin: 12px 0; font-size: 11px; }
            table { border-collapse: collapse; width: 100%; font-size: 9px; margin: 12px 0; }
            th, td { border: 1px solid #888; padding: 5px 4px; }
            th { background: #eee; text-align: left; }
            .n { text-align: right; white-space: nowrap; }
            .total { font-weight: bold; background: #eee; }
            .small { font-size: 10px; }
          </style>
        </head>
        <body>
          <h1>MILLSTOCK — HISTORICAL STOCK REPORT</h1>
          <div class="sub">Period: ${htmlEscape(toDMY(appliedFrom))} to ${htmlEscape(toDMY(appliedTo))}</div>
          ${
            report.ledger_reconciled
              ? `<div class="small">Ledger reconciliation: Passed against current item balances.</div>`
              : `<div class="warning">WARNING: ${report.unreconciled_item_count} item balance(s) do not reconcile with the transaction ledger. Historical figures require review.</div>`
          }
          <table>
            <thead>
              <tr>
                <th>Size</th><th>Grade</th><th>Category</th>
                <th>Opening</th><th>Production</th><th>Purchase</th>
                <th>Sale</th><th>Transfer net</th><th>Weight loss</th><th>Closing</th>
              </tr>
            </thead>
            <tbody>
              ${bodyRows}
              <tr class="total">
                <td colspan="9">GRAND TOTAL</td>
                <td class="n">${num(grandTotal)}</td>
              </tr>
            </tbody>
          </table>
          <h3>Category totals</h3>
          <table>
            <thead><tr><th>Category</th><th>Closing MT</th></tr></thead>
            <tbody>
              ${categoryRows}
              <tr class="total"><td>GRAND TOTAL</td><td class="n">${num(grandTotal)}</td></tr>
            </tbody>
          </table>
          <p class="small">${htmlEscape(report.ledger_note)}</p>
          <p class="small">All quantities are in Metric Tonnes (MT).</p>
        </body>
        </html>
      `;

      const file = await Print.printToFileAsync({ html, base64: false });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, {
          mimeType: "application/pdf",
          dialogTitle: "Share MILLSTOCK PDF Report",
        });
      } else {
        Alert.alert("PDF created", file.uri);
      }
    } catch (error: any) {
      Alert.alert("PDF export failed", error?.message || "Please try again.");
    }
  };

  const cell = (value: string, width: number, align: "left" | "right" = "left") => (
    <Text
      style={{
        width,
        paddingHorizontal: 6,
        paddingVertical: 9,
        color: colors.onSurface,
        fontSize: 11,
        textAlign: align,
        borderBottomWidth: 1,
        borderColor: colors.border,
        fontVariant: align === "right" ? ["tabular-nums"] : undefined,
      }}
    >
      {value}
    </Text>
  );

  const renderRow = (row: HistoricalStockRow, index: number) => (
    <View
      key={`${row.item_id}-${index}`}
      style={{
        flexDirection: "row",
        backgroundColor: index % 2 ? colors.surfaceSecondary : colors.surface,
      }}
    >
      {cell(row.size_label, 112)}
      {cell(row.grade, 72)}
      {cell(CATEGORY_LABELS[row.category], 100)}
      {cell(num(row.opening_mt), 82, "right")}
      {cell(num(row.production_mt), 82, "right")}
      {cell(num(row.purchase_mt), 82, "right")}
      {cell(num(row.sale_mt), 82, "right")}
      {cell(num(row.transfer_net_mt), 82, "right")}
      {cell(num(row.weight_loss_mt), 82, "right")}
      {cell(num(row.closing_mt), 88, "right")}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + spacing.md,
          paddingBottom: insets.bottom + 28,
        }}
      >
        <View style={{ paddingHorizontal: spacing.lg, gap: spacing.md }}>
          <Text style={{ fontSize: 28, fontWeight: "900", color: colors.onSurface }}>
            STOCK REPORTS
          </Text>

          <Text style={{ color: colors.muted, fontSize: font.sm }}>
            Historical stock by individual item, size, grade and category.
            All figures are in MT.
          </Text>

          <View style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 11, fontWeight: "800", color: colors.muted, marginBottom: 5 }}>
                FROM (DD-MM-YYYY)
              </Text>
              <TextInput
                value={from}
                onChangeText={setFrom}
                placeholder="27-10-2026"
                keyboardType="numbers-and-punctuation"
                style={{
                  height: 44,
                  borderWidth: 1.5,
                  borderColor: colors.borderStrong,
                  paddingHorizontal: 9,
                  color: colors.onSurface,
                }}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 11, fontWeight: "800", color: colors.muted, marginBottom: 5 }}>
                TO (DD-MM-YYYY)
              </Text>
              <TextInput
                value={to}
                onChangeText={setTo}
                placeholder="DD-MM-YYYY"
                keyboardType="numbers-and-punctuation"
                style={{
                  height: 44,
                  borderWidth: 1.5,
                  borderColor: colors.borderStrong,
                  paddingHorizontal: 9,
                  color: colors.onSurface,
                }}
              />
            </View>
          </View>

          <View style={{ flexDirection: "row", gap: 8 }}>
            {([
              ["TODAY", "today"],
              ["THIS MONTH", "month"],
              ["FROM START", "all"],
            ] as const).map(([label, kind]) => (
              <Pressable
                key={kind}
                onPress={() => setQuickRange(kind)}
                style={{
                  flex: 1,
                  minHeight: 38,
                  justifyContent: "center",
                  alignItems: "center",
                  borderWidth: 1,
                  borderColor: colors.borderStrong,
                  paddingHorizontal: 4,
                }}
              >
                <Text style={{ fontSize: 10, fontWeight: "800", color: colors.onSurface }}>
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>

          <Pressable
            onPress={applyRange}
            style={{
              minHeight: 46,
              backgroundColor: colors.brandPrimary,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ color: colors.onBrandPrimary, fontWeight: "900" }}>
              GENERATE REPORT
            </Text>
          </Pressable>

          {reportQuery.isLoading && (
            <View style={{ padding: 25, alignItems: "center" }}>
              <ActivityIndicator size="large" color={colors.brand} />
              <Text style={{ color: colors.muted, marginTop: 10 }}>
                Preparing historical stock report...
              </Text>
            </View>
          )}

          {reportQuery.isError && (
            <View style={{ padding: 12, borderWidth: 1, borderColor: colors.error }}>
              <Text style={{ color: colors.error, fontWeight: "800" }}>
                Report could not be loaded
              </Text>
              <Text style={{ color: colors.onSurface, marginTop: 5 }}>
                {(reportQuery.error as Error).message}
              </Text>
              <Pressable onPress={() => reportQuery.refetch()} style={{ marginTop: 10 }}>
                <Text style={{ color: colors.brandPrimary, fontWeight: "800" }}>
                  RETRY
                </Text>
              </Pressable>
            </View>
          )}

          {report && (
            <>
              <View style={{
                padding: 12,
                borderWidth: 1,
                borderColor: report.ledger_reconciled ? colors.success : colors.error,
                gap: 5,
              }}>
                <Text style={{
                  fontWeight: "900",
                  color: report.ledger_reconciled ? colors.success : colors.error,
                }}>
                  {report.ledger_reconciled
                    ? "LEDGER RECONCILIATION PASSED"
                    : "LEDGER RECONCILIATION WARNING"}
                </Text>
                <Text style={{ color: colors.onSurface, fontSize: 12 }}>
                  {report.ledger_note}
                </Text>
                <Text style={{ color: colors.muted, fontSize: 11 }}>
                  Current total stock: {num(report.current_stock_mt)} MT
                </Text>
              </View>

              <Text style={{ fontSize: 16, fontWeight: "900", color: colors.onSurface }}>
                CATEGORY CLOSING TOTALS
              </Text>

              {categories.map((c) => (
                <View
                  key={c}
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    paddingVertical: 8,
                    borderBottomWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <Text style={{ color: colors.onSurface, fontWeight: "700" }}>
                    {CATEGORY_LABELS[c]}
                  </Text>
                  <Text style={{ color: colors.onSurface, fontWeight: "800", fontVariant: ["tabular-nums"] }}>
                    {num(totals[c])} MT
                  </Text>
                </View>
              ))}

              <View style={{
                flexDirection: "row",
                justifyContent: "space-between",
                paddingVertical: 12,
                borderTopWidth: 2,
                borderColor: colors.onSurface,
              }}>
                <Text style={{ color: colors.onSurface, fontWeight: "900" }}>
                  COMPLETE STOCK TOTAL
                </Text>
                <Text style={{ color: colors.onSurface, fontWeight: "900" }}>
                  {num(grandTotal)} MT
                </Text>
              </View>

              <Text style={{ color: colors.onSurface, fontSize: 16, fontWeight: "900", marginTop: 10 }}>
                ITEM-WISE DETAILS ({rows.length} rows)
              </Text>

              <Text style={{ color: colors.muted, fontSize: 11 }}>
                Non-zero closing balances and negative balances are included.
              </Text>

              <ScrollView horizontal showsHorizontalScrollIndicator>
                <View>
                  <View style={{ flexDirection: "row", backgroundColor: colors.surfaceInverse }}>
                    {[
                      ["SIZE", 112, "left"],
                      ["GRADE", 72, "left"],
                      ["CATEGORY", 100, "left"],
                      ["OPENING", 82, "right"],
                      ["PRODUCTION", 82, "right"],
                      ["PURCHASE", 82, "right"],
                      ["SALE", 82, "right"],
                      ["TRANSFER NET", 82, "right"],
                      ["WEIGHT LOSS", 82, "right"],
                      ["CLOSING", 88, "right"],
                    ].map(([label, width]) => (
                      <Text
                        key={String(label)}
                        style={{
                          width: Number(width),
                          padding: 7,
                          color: colors.onSurfaceInverse,
                          fontSize: 10,
                          fontWeight: "900",
                        }}
                      >
                        {String(label)}
                      </Text>
                    ))}
                  </View>
                  {rows.map(renderRow)}
                  {!rows.length && (
                    <Text style={{ padding: 18, color: colors.muted }}>
                      No non-zero stock rows for this period.
                    </Text>
                  )}
                  <View style={{ flexDirection: "row", backgroundColor: colors.surfaceSecondary }}>
                    {cell("GRAND TOTAL", 366)}
                    {cell(num(grandTotal), 88, "right")}
                  </View>
                </View>
              </ScrollView>

              <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
                <Pressable
                  onPress={exportExcel}
                  style={{
                    flex: 1,
                    minHeight: 46,
                    justifyContent: "center",
                    alignItems: "center",
                    backgroundColor: colors.brandPrimary,
                  }}
                >
                  <Text style={{ color: colors.onBrandPrimary, fontWeight: "900" }}>
                    EXPORT EXCEL
                  </Text>
                </Pressable>
                <Pressable
                  onPress={exportPdf}
                  style={{
                    flex: 1,
                    minHeight: 46,
                    justifyContent: "center",
                    alignItems: "center",
                    borderWidth: 1.5,
                    borderColor: colors.onSurface,
                  }}
                >
                  <Text style={{ color: colors.onSurface, fontWeight: "900" }}>
                    EXPORT PDF
                  </Text>
                </Pressable>
              </View>
            </>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

export default ReportScreen;
