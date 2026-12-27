

import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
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
const START_ISO = "2026-10-27";

const categories: Category[] = [
  "main",
  "end_cutting",
  "under_over",
  "miss_roll",
];

const num = (v: number) => fmtMT(Number(v || 0));

const isoToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const todayDMY = () => toDMY(isoToday());

function htmlEscape(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function shiftDate(value: string, days: number) {
  const iso = fromDMY(value);
  if (!iso) return value;

  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);

  return toDMY(
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
  );
}

type SummaryRow = {
  label: string;
  category: string;
  opening_mt: number;
  production_mt: number;
  purchase_mt: number;
  sale_mt: number;
  transfer_net_mt: number;
  weight_loss_mt: number;
  closing_mt: number;
};

function aggregateRows(
  rows: HistoricalStockRow[],
  getKey: (r: HistoricalStockRow) => string,
  getLabel: (r: HistoricalStockRow) => string
): SummaryRow[] {
  const map = new Map<string, SummaryRow>();

  for (const r of rows) {
    const key = getKey(r);
    let item = map.get(key);

    if (!item) {
      item = {
        label: getLabel(r),
        category: CATEGORY_LABELS[r.category],
        opening_mt: 0,
        production_mt: 0,
        purchase_mt: 0,
        sale_mt: 0,
        transfer_net_mt: 0,
        weight_loss_mt: 0,
        closing_mt: 0,
      };
      map.set(key, item);
    }

    item.opening_mt += Number(r.opening_mt || 0);
    item.production_mt += Number(r.production_mt || 0);
    item.purchase_mt += Number(r.purchase_mt || 0);
    item.sale_mt += Number(r.sale_mt || 0);
    item.transfer_net_mt += Number(r.transfer_net_mt || 0);
    item.weight_loss_mt += Number(r.weight_loss_mt || 0);
    item.closing_mt += Number(r.closing_mt || 0);
  }

  return [...map.values()].sort(
    (a, b) =>
      a.category.localeCompare(b.category) ||
      a.label.localeCompare(b.label, undefined, { numeric: true })
  );
}

function CalendarPicker({
  visible,
  value,
  onClose,
  onSelect,
  colors,
}: {
  visible: boolean;
  value: string;
  onClose: () => void;
  onSelect: (v: string) => void;
  colors: any;
}) {
  const initialISO = fromDMY(value) || isoToday();
  const initial = new Date(`${initialISO}T12:00:00`);

  const [month, setMonth] = useState(initial.getMonth());
  const [year, setYear] = useState(initial.getFullYear());

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const monthName = new Date(year, month, 1).toLocaleString(
    "en-IN",
    { month: "long" }
  );

  const selectedISO = fromDMY(value);

  const changeMonth = (step: number) => {
    const d = new Date(year, month + step, 1);
    setMonth(d.getMonth());
    setYear(d.getFullYear());
  };

  const chooseDay = (day: number) => {
    const iso = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

    if (iso < START_ISO) {
      Alert.alert(
        "Date not available",
        "Reporting starts from 27-10-2026."
      );
      return;
    }

    onSelect(toDMY(iso));
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      onShow={() => {
        const currentISO = fromDMY(value) || isoToday();
        const current = new Date(`${currentISO}T12:00:00`);
        setMonth(current.getMonth());
        setYear(current.getFullYear());
      }}
    >
      <View
        style={{
          flex: 1,
          backgroundColor: "rgba(0,0,0,0.5)",
          justifyContent: "center",
          padding: 20,
        }}
      >
        <View
          style={{
            backgroundColor: colors.surface,
            padding: 16,
            borderRadius: 12,
            maxWidth: 390,
            width: "100%",
            alignSelf: "center",
          }}
        >
          <Text
            style={{
              color: colors.onSurface,
              fontSize: 18,
              fontWeight: "900",
              marginBottom: 14,
            }}
          >
            SELECT DATE
          </Text>

          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <Pressable
              onPress={() => changeMonth(-1)}
              style={{ padding: 10 }}
            >
              <Text style={{ color: colors.brandPrimary, fontSize: 22 }}>
                ‹
              </Text>
            </Pressable>

            <Text
              style={{
                color: colors.onSurface,
                fontWeight: "800",
                fontSize: 16,
              }}
            >
              {monthName} {year}
            </Text>

            <Pressable
              onPress={() => changeMonth(1)}
              style={{ padding: 10 }}
            >
              <Text style={{ color: colors.brandPrimary, fontSize: 22 }}>
                ›
              </Text>
            </Pressable>
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 8 }}>
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(d => (
              <View
                key={d}
                style={{
                  width: "14.2857%",
                  alignItems: "center",
                  paddingVertical: 8,
                }}
              >
                <Text
                  style={{
                    color: colors.muted,
                    fontSize: 11,
                    fontWeight: "800",
                  }}
                >
                  {d}
                </Text>
              </View>
            ))}

            {Array.from({ length: firstDay }, (_, i) => (
              <View
                key={`blank-${i}`}
                style={{ width: "14.2857%", height: 42 }}
              />
            ))}

            {Array.from({ length: daysInMonth }, (_, i) => {
              const day = i + 1;
              const iso = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
              const selected = iso === selectedISO;
              const disabled = iso < START_ISO;

              return (
                <Pressable
                  key={day}
                  disabled={disabled}
                  onPress={() => chooseDay(day)}
                  style={{
                    width: "14.2857%",
                    height: 42,
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: 22,
                    backgroundColor: selected
                      ? colors.brandPrimary
                      : "transparent",
                    opacity: disabled ? 0.3 : 1,
                  }}
                >
                  <Text
                    style={{
                      color: selected
                        ? colors.onBrandPrimary
                        : colors.onSurface,
                      fontWeight: selected ? "900" : "600",
                    }}
                  >
                    {day}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Pressable
            onPress={onClose}
            style={{
              alignSelf: "flex-end",
              padding: 12,
              marginTop: 8,
            }}
          >
            <Text
              style={{
                color: colors.brandPrimary,
                fontWeight: "900",
              }}
            >
              CLOSE
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

export default function ReportScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  const [from, setFrom] = useState(START_DATE);
  const [to, setTo] = useState(todayDMY());
  const [appliedFrom, setAppliedFrom] = useState(START_ISO);
  const [appliedTo, setAppliedTo] = useState(isoToday());
  const [excelLoading, setExcelLoading] = useState(false);
  const [calendarField, setCalendarField] =
    useState<"from" | "to" | null>(null);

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

  const grandTotal = categories.reduce(
    (sum, c) => sum + totals[c],
    0
  );

  const sizeSummary = useMemo(
    () =>
      aggregateRows(
        rows,
        r => `${r.category}||${r.size_label}`,
        r => r.size_label
      ),
    [rows]
  );

  const gradeSummary = useMemo(
    () =>
      aggregateRows(
        rows,
        r => `${r.category}||${r.grade.trim().toUpperCase()}`,
        r => r.grade
      ),
    [rows]
  );

  const applyRange = (start = from, end = to) => {
    const startISO = fromDMY(start);
    const endISO = fromDMY(end);

    if (!startISO || !endISO || startISO > endISO) {
      Alert.alert(
        "Invalid date range",
        "Enter valid dates in DD-MM-YYYY format. The starting date must not be after the ending date."
      );
      return;
    }

    if (startISO < START_ISO) {
      Alert.alert(
        "Date not available",
        "MILLSTOCK reporting starts from 27-10-2026."
      );
      return;
    }

    setFrom(start);
    setTo(end);
    setAppliedFrom(startISO);
    setAppliedTo(endISO);
  };

  const setQuickRange = (kind: "today" | "month" | "all") => {
    const end = todayDMY();
    const now = new Date();

    if (kind === "today") {
      applyRange(end, end);
    } else if (kind === "month") {
      const start = toDMY(
        `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`
      );
      applyRange(start, end);
    } else {
      applyRange(START_DATE, end);
    }
  };

  const changeDate = (field: "from" | "to", days: number) => {
    if (field === "from") {
      setFrom(shiftDate(from, days));
    } else {
      setTo(shiftDate(to, days));
    }
  };

  const exportExcel = async () => {
    if (!report || excelLoading) return;

    setExcelLoading(true);

    try {
      const uri =
        `${API_BASE}/stock/report.xlsx?date_from=${appliedFrom}&date_to=${appliedTo}`;

      const headers: Record<string, string> = {};
      const token = getApiToken();

      if (token) headers.Authorization = `Bearer ${token}`;

      if (Platform.OS === "web") {
        const response = await fetch(uri, { headers });

        if (!response.ok) {
          let message = `Excel download failed (${response.status})`;
          try {
            const data = await response.json();
            message = data.detail || data.message || message;
          } catch {}
          throw new Error(message);
        }

        const blob = await response.blob();
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement("a");

        link.href = objectUrl;
        link.download =
          `MILLSTOCK_Historical_Report_${appliedFrom}_to_${appliedTo}.xlsx`;

        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
      } else {
        const result = await FileSystem.downloadAsync(
          uri,
          `${FileSystem.cacheDirectory}MILLSTOCK_Historical_Report.xlsx`,
          { headers }
        );

        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(result.uri, {
            mimeType:
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            dialogTitle: "Share MILLSTOCK Excel Report",
          });
        } else {
          Alert.alert("Excel created", result.uri);
        }
      }
    } catch (error: any) {
      Alert.alert(
        "Excel export failed",
        error?.message || "Please try again."
      );
    } finally {
      setExcelLoading(false);
    }
  };

  const makeSummaryTable = (
    title: string,
    data: SummaryRow[]
  ) => {
    const body = data.map(r => `
      <tr>
        <td>${htmlEscape(r.category)}</td>
        <td>${htmlEscape(r.label)}</td>
        <td class="n">${num(r.opening_mt)}</td>
        <td class="n">${num(r.production_mt)}</td>
        <td class="n">${num(r.purchase_mt)}</td>
        <td class="n">${num(r.sale_mt)}</td>
        <td class="n">${num(r.transfer_net_mt)}</td>
        <td class="n">${num(r.weight_loss_mt)}</td>
        <td class="n">${num(r.closing_mt)}</td>
      </tr>
    `).join("");

    const sum = (key: keyof SummaryRow) =>
      data.reduce(
        (s, r) => s + Number(r[key] || 0),
        0
      );

    return `
      <h2>${htmlEscape(title)}</h2>
      <table>
        <thead>
          <tr>
            <th>Category</th>
            <th>${title === "SIZE-WISE SUMMARY" ? "Size" : "Grade"}</th>
            <th>Opening</th>
            <th>Production</th>
            <th>Purchase</th>
            <th>Sale</th>
            <th>Transfer net</th>
            <th>Weight loss</th>
            <th>Closing</th>
          </tr>
        </thead>
        <tbody>
          ${body}
          <tr class="total">
            <td colspan="2">TOTAL</td>
            <td class="n">${num(sum("opening_mt"))}</td>
            <td class="n">${num(sum("production_mt"))}</td>
            <td class="n">${num(sum("purchase_mt"))}</td>
            <td class="n">${num(sum("sale_mt"))}</td>
            <td class="n">${num(sum("transfer_net_mt"))}</td>
            <td class="n">${num(sum("weight_loss_mt"))}</td>
            <td class="n">${num(sum("closing_mt"))}</td>
          </tr>
        </tbody>
      </table>
    `;
  };

  const exportPdf = async () => {
    if (!report) return;

    try {
      const itemRows = rows.map(r => `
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

      const categoryRows = categories.map(c => `
        <tr>
          <td>${htmlEscape(CATEGORY_LABELS[c])}</td>
          <td class="n">${num(totals[c])}</td>
        </tr>
      `).join("");

      const html = `
        <!doctype html>
        <html>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>MILLSTOCK Historical Stock Report</title>
          <style>
            @page { size: A4 landscape; margin: 10mm; }
            * { box-sizing: border-box; }
            body { font-family: Arial, sans-serif; color: #111; font-size: 9px; }
            h1 { font-size: 19px; margin: 0 0 5px; }
            h2 { font-size: 13px; margin: 18px 0 7px; page-break-after: avoid; }
            .sub { font-size: 10px; margin-bottom: 12px; }
            .note { margin: 8px 0; font-size: 9px; }
            .warning { padding: 8px; border: 1px solid #a16207; margin: 10px 0; }
            table { border-collapse: collapse; width: 100%; margin: 7px 0 14px; font-size: 8px; }
            th, td { border: 1px solid #888; padding: 4px 3px; }
            th { background: #e8e8e8; text-align: left; }
            thead { display: table-header-group; }
            tr { page-break-inside: avoid; }
            .n { text-align: right; white-space: nowrap; }
            .total { font-weight: bold; background: #e5eaf1; }
          </style>
        </head>
        <body>
          <h1>MILLSTOCK — HISTORICAL STOCK REPORT</h1>
          <div class="sub">
            Period: ${htmlEscape(toDMY(appliedFrom))}
            to ${htmlEscape(toDMY(appliedTo))}
          </div>

          ${
            report.ledger_reconciled
              ? `<div class="note">Ledger reconciliation: PASSED against current item balances.</div>`
              : `<div class="warning">LEDGER RECONCILIATION WARNING: ${Number(report.unreconciled_item_count)} item balance(s) do not reconcile with the transaction ledger. Historical figures require review.</div>`
          }

          <h2>CATEGORY-WISE SUMMARY</h2>
          <table>
            <thead>
              <tr><th>Category</th><th>Closing MT</th></tr>
            </thead>
            <tbody>
              ${categoryRows}
              <tr class="total">
                <td>GRAND TOTAL</td>
                <td class="n">${num(grandTotal)}</td>
              </tr>
            </tbody>
          </table>

          ${makeSummaryTable("SIZE-WISE SUMMARY", sizeSummary)}
          ${makeSummaryTable("GRADE-WISE SUMMARY", gradeSummary)}

          <h2>ITEM-WISE DETAILS (${rows.length} rows)</h2>
          <table>
            <thead>
              <tr>
                <th>Size</th><th>Grade</th><th>Category</th>
                <th>Opening</th><th>Production</th><th>Purchase</th>
                <th>Sale</th><th>Transfer net</th><th>Weight loss</th><th>Closing</th>
              </tr>
            </thead>
            <tbody>
              ${itemRows}
              <tr class="total">
                <td colspan="9">GRAND TOTAL CLOSING</td>
                <td class="n">${num(grandTotal)}</td>
              </tr>
            </tbody>
          </table>

          <p class="note">${htmlEscape(report.ledger_note)}</p>
          <p class="note">
            All quantities are in Metric Tonnes (MT).
            Size-wise and grade-wise summaries are grouped separately within each category.
          </p>
        </body>
        </html>
      `;

      if (Platform.OS === "web") {
        const blob = new Blob(
          [html],
          { type: "text/html;charset=utf-8" }
        );
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement("a");

        link.href = objectUrl;
        link.target = "_blank";
        link.rel = "noopener";
        link.click();

        setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);

        Alert.alert(
          "PDF report opened",
          "The report has opened in a separate tab. Use your browser's Print option and select Save as PDF."
        );
      } else {
        const file = await Print.printToFileAsync({
   
