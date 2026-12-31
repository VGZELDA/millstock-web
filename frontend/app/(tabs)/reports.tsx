

import { useMemo, useState } from "react";
import { useLocalSearchParams } from "expo-router";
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

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const todayDMY = () => toDMY(todayISO());

function shiftDate(value: string, days: number) {
  const iso = fromDMY(value);
  if (!iso) return value;

  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);

  return toDMY(
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
  );
}

function escapeHTML(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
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

function aggregate(
  rows: HistoricalStockRow[],
  field: "size_label" | "grade"
): SummaryRow[] {
  const map = new Map<string, SummaryRow>();

  rows.forEach(r => {
    const label = String(r[field] || "Unspecified");
    const key = `${r.category}||${label.trim().toUpperCase()}`;

    let item = map.get(key);

    if (!item) {
      item = {
        label,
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
  });

  return [...map.values()].sort(
    (a, b) =>
      a.category.localeCompare(b.category) ||
      a.label.localeCompare(b.label, undefined, { numeric: true })
  );
}

function CalendarPicker({
  visible,
  value,
  colors,
  onClose,
  onSelect,
}: {
  visible: boolean;
  value: string;
  colors: any;
  onClose: () => void;
  onSelect: (value: string) => void;
}) {
  const iso = fromDMY(value) || todayISO();
  const initial = new Date(`${iso}T12:00:00`);

  const [month, setMonth] = useState(initial.getMonth());
  const [year, setYear] = useState(initial.getFullYear());

  const days = new Date(year, month + 1, 0).getDate();
  const offset = new Date(year, month, 1).getDay();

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

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      onShow={() => {
        const current = fromDMY(value) || todayISO();
        const d = new Date(`${current}T12:00:00`);
        setMonth(d.getMonth());
        setYear(d.getFullYear());
      }}
    >
      <View
        style={{
          flex: 1,
          backgroundColor: "rgba(0,0,0,0.5)",
          justifyContent: "center",
          padding: 18,
        }}
      >
        <View
          style={{
            backgroundColor: colors.surface,
            padding: 16,
            borderRadius: 12,
            width: "100%",
            maxWidth: 390,
            alignSelf: "center",
          }}
        >
          <Text
            style={{
              color: colors.onSurface,
              fontWeight: "900",
              fontSize: 18,
              marginBottom: 12,
            }}
          >
            SELECT DATE
          </Text>

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Pressable onPress={() => changeMonth(-1)} style={{ padding: 10 }}>
              <Text style={{ color: colors.brandPrimary, fontSize: 24 }}>‹</Text>
            </Pressable>

            <Text style={{ color: colors.onSurface, fontWeight: "800" }}>
              {monthName} {year}
            </Text>

            <Pressable onPress={() => changeMonth(1)} style={{ padding: 10 }}>
              <Text style={{ color: colors.brandPrimary, fontSize: 24 }}>›</Text>
            </Pressable>
          </View>

          <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(day => (
              <View
                key={day}
                style={{
                  width: "14.2857%",
                  alignItems: "center",
                  paddingVertical: 8,
                }}
              >
                <Text style={{ color: colors.muted, fontSize: 11 }}>
                  {day}
                </Text>
              </View>
            ))}

            {Array.from({ length: offset }, (_, i) => (
              <View
                key={`blank-${i}`}
                style={{ width: "14.2857%", height: 42 }}
              />
            ))}

            {Array.from({ length: days }, (_, i) => {
              const day = i + 1;
              const dateISO =
                `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

              const selected = dateISO === selectedISO;
              const disabled = dateISO < START_ISO;

              return (
                <Pressable
                  key={day}
                  disabled={disabled}
                  onPress={() => {
                    if (disabled) return;
                    onSelect(toDMY(dateISO));
                    onClose();
                  }}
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
            style={{ alignSelf: "flex-end", padding: 12 }}
          >
            <Text style={{ color: colors.brandPrimary, fontWeight: "900" }}>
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
  const params = useLocalSearchParams<{
    from?: string;
    to?: string;
    category?: string;
    grade?: string;
    size?: string;
    type?: string;
  }>();

  const initialFrom = params.from && fromDMY(toDMY(params.from)) === params.from
    ? params.from
    : START_ISO;
  const initialTo = params.to && fromDMY(toDMY(params.to)) === params.to
    ? params.to
    : todayISO();
  const selectedCategory = categories.includes(params.category as Category)
    ? params.category as Category
    : null;
  const selectedGrade = String(params.grade || "").trim();
  const selectedSize = String(params.size || "").trim();
  const selectedType = String(params.type || "").trim();

  const [from, setFrom] = useState(toDMY(initialFrom));
  const [to, setTo] = useState(toDMY(initialTo));
  const [appliedFrom, setAppliedFrom] = useState(initialFrom);
  const [appliedTo, setAppliedTo] = useState(initialTo);
  const [calendarField, setCalendarField] =
    useState<"from" | "to" | null>(null);
  const [excelLoading, setExcelLoading] = useState(false);

  const reportQuery = useQuery({
    queryKey: ["historical-stock-report", appliedFrom, appliedTo],
    queryFn: () =>
      api<HistoricalStockReport>(
        `/stock/report?date_from=${appliedFrom}&date_to=${appliedTo}`
      ),
  });

  const report = reportQuery.data;
  const rows = useMemo(() => (report?.rows ?? []).filter(row => {
    if (selectedCategory && row.category !== selectedCategory) return false;
    if (selectedGrade && String(row.grade || "").toLowerCase() !== selectedGrade.toLowerCase()) return false;
    if (selectedSize && !String(row.size_label || "").toLowerCase().includes(selectedSize.toLowerCase())) return false;
    return true;
  }), [report?.rows, selectedCategory, selectedGrade, selectedSize]);
  const hasRowFilters = !!(selectedCategory || selectedGrade || selectedSize);
  const filterDescription = [
    selectedCategory ? CATEGORY_LABELS[selectedCategory] : "",
    selectedGrade ? `Grade: ${selectedGrade}` : "",
    selectedSize ? `Size contains: ${selectedSize}` : "",
    selectedType ? `History transaction type: ${selectedType.replace(/_/g, " ")}` : "",
  ].filter(Boolean).join(" | ");

  const totals = useMemo(() => {
    const result: Record<Category, number> = {
      main: 0,
      end_cutting: 0,
      under_over: 0,
      miss_roll: 0,
    };

    rows.forEach(r => {
      result[r.category] += Number(r.closing_mt || 0);
    });

    return result;
  }, [rows]);

  const grandTotal = categories.reduce(
    (sum, c) => sum + totals[c],
    0
  );

  const sizeRows = useMemo(() => aggregate(rows, "size_label"), [rows]);
  const gradeRows = useMemo(() => aggregate(rows, "grade"), [rows]);

  const applyRange = (start = from, end = to) => {
    const startISO = fromDMY(start);
    const endISO = fromDMY(end);

    if (!startISO || !endISO || startISO > endISO) {
      Alert.alert(
        "Invalid date range",
        "Please enter valid dates in DD-MM-YYYY format. The starting date cannot be after the ending date."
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

  const quickRange = (kind: "today" | "month" | "all") => {
    const end = todayDMY();
    const d = new Date();

    if (kind === "today") {
      applyRange(end, end);
    } else if (kind === "month") {
      const start = toDMY(
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`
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
      const excelParams = new URLSearchParams({
        date_from: appliedFrom,
        date_to: appliedTo,
        ...(selectedCategory ? { category: selectedCategory } : {}),
        ...(selectedGrade ? { grade: selectedGrade } : {}),
        ...(selectedSize ? { q: selectedSize } : {}),
      });
      const uri = `${API_BASE}/stock/report.xlsx?${excelParams.toString()}`;

      const headers: Record<string, string> = {};
      const token = getApiToken();

      if (token) headers.Authorization = `Bearer ${token}`;

      if (Platform.OS === "web") {
        const response = await fetch(uri, { headers });

        if (!response.ok) {
          throw new Error(`Excel download failed (${response.status})`);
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

  const summaryHTML = (
    title: string,
    data: SummaryRow[],
    secondHeading: string
  ) => {
    const total = (key: keyof SummaryRow) =>
      data.reduce((sum, r) => sum + Number(r[key] || 0), 0);

    return `
      <h2>${escapeHTML(title)}</h2>
      <table>
        <thead>
          <tr>
            <th>Category</th>
            <th>${escapeHTML(secondHeading)}</th>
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
          ${data.map(r => `
            <tr>
              <td>${escapeHTML(r.category)}</td>
              <td>${escapeHTML(r.label)}</td>
              <td class="n">${num(r.opening_mt)}</td>
              <td class="n">${num(r.production_mt)}</td>
              <td class="n">${num(r.purchase_mt)}</td>
              <td class="n">${num(r.sale_mt)}</td>
              <td class="n">${num(r.transfer_net_mt)}</td>
              <td class="n">${num(r.weight_loss_mt)}</td>
              <td class="n">${num(r.closing_mt)}</td>
            </tr>
          `).join("")}
          <tr class="total">
            <td colspan="2">TOTAL</td>
            <td class="n">${num(total("opening_mt"))}</td>
            <td class="n">${num(total("production_mt"))}</td>
            <td class="n">${num(total("purchase_mt"))}</td>
            <td class="n">${num(total("sale_mt"))}</td>
            <td class="n">${num(total("transfer_net_mt"))}</td>
            <td class="n">${num(total("weight_loss_mt"))}</td>
            <td class="n">${num(total("closing_mt"))}</td>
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
          <td>${escapeHTML(r.size_label)}</td>
          <td>${escapeHTML(r.grade)}</td>
          <td>${escapeHTML(CATEGORY_LABELS[r.category])}</td>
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
          <td>${escapeHTML(CATEGORY_LABELS[c])}</td>
          <td class="n">${num(totals[c])}</td>
        </tr>
      `).join("");

      const html = `
        <!doctype html>
        <html>
        <head>
          <meta charset="utf-8" />
          <title>MILLSTOCK Historical Stock Report</title>
          <style>
            @page { size: A4 landscape; margin: 10mm; }
            body { font-family: Arial, sans-serif; color: #111; font-size: 9px; }
            h1 { font-size: 19px; margin-bottom: 5px; }
            h2 { font-size: 13px; margin-top: 18px; }
            .sub { font-size: 10px; margin-bottom: 12px; }
            .note { font-size: 9px; margin-top: 10px; }
            .warning { padding: 8px; border: 1px solid #a16207; margin: 10px 0; }
            table { border-collapse: collapse; width: 100%; margin: 8px 0 14px; font-size: 8px; }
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
            Period: ${escapeHTML(toDMY(appliedFrom))}
            to ${escapeHTML(toDMY(appliedTo))}
            ${filterDescription ? `<br/>Filters: ${escapeHTML(filterDescription)}` : ""}
          </div>

          ${
            report.ledger_reconciled
              ? `<p>Overall ledger reconciliation: PASSED.</p>`
              : `<div class="warning">OVERALL LEDGER RECONCILIATION WARNING: ${Number(report.unreconciled_item_count)} item balance(s) do not reconcile with the transaction ledger.</div>`
          }

          <h2>CATEGORY-WISE SUMMARY</h2>
          <table>
            <thead><tr><th>Category</th><th>Closing MT</th></tr></thead>
            <tbody>
              ${categoryRows}
              <tr class="total">
                <td>GRAND TOTAL</td>
                <td class="n">${num(grandTotal)}</td>
              </tr>
            </tbody>
          </table>

          ${summaryHTML("SIZE-WISE SUMMARY", sizeRows, "Size")}
          ${summaryHTML("GRADE-WISE SUMMARY", gradeRows, "Grade")}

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

          <p class="note">Overall ledger status: ${escapeHTML(report.ledger_note)}</p>
          ${filterDescription ? `<p class="note">Applied History filters: ${escapeHTML(filterDescription)}</p>` : ""}
          <p class="note">All quantities are in Metric Tonnes (MT).</p>
        </body>
        </html>
      `;

      if (Platform.OS === "web") {
        const printWindow = window.open("", "_blank");

        if (!printWindow) {
          throw new Error("Allow pop-ups in your browser to open the PDF report.");
        }

        printWindow.document.open();
        printWindow.document.write(html);
        printWindow.document.close();

        Alert.alert(
          "Report opened",
          "Use the new tab's Print option and select Save as PDF."
        );
      } else {
        const file = await Print.printToFileAsync({
          html,
          base64: false,
        });

        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(file.uri, {
            mimeType: "application/pdf",
            dialogTitle: "Share MILLSTOCK PDF Report",
          });
        } else {
          Alert.alert("PDF created", file.uri);
        }
      }
    } catch (error: any) {
      Alert.alert(
        "PDF export failed",
        error?.message || "Please try again."
      );
    }
  };

  const cell = (
    value: string,
    width: number,
    align: "left" | "right" = "left"
  ) => (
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

  const renderItemRow = (row: HistoricalStockRow, index: number) => (
    <View
      key={`${row.item_id}-${index}`}
      style={{
        flexDirection: "row",
        backgroundColor:
          index % 2 ? colors.surfaceSecondary : colors.surface,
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

  const tableHeader = (
    <View
      style={{
        flexDirection: "row",
        backgroundColor: colors.surfaceInverse,
      }}
    >
      {[
        ["SIZE", 112],
        ["GRADE", 72],
        ["CATEGORY", 100],
        ["OPENING", 82],
        ["PRODUCTION", 82],
        ["PURCHASE", 82],
        ["SALE", 82],
        ["TRANSFER NET", 82],
        ["WEIGHT LOSS", 82],
        ["CLOSING", 88],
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
  );

  const dateField = (
    label: string,
    value: string,
    field: "from" | "to",
    onChangeText: (value: string) => void
  ) => (
    <View style={{ flex: 1 }}>
      <Text
        style={{
          fontSize: 11,
          fontWeight: "800",
          color: colors.muted,
          marginBottom: 5,
        }}
      >
        {label}
      </Text>

      <View style={{ flexDirection: "row", gap: 5 }}>
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder="DD-MM-YYYY"
          keyboardType="numbers-and-punctuation"
          style={{
            flex: 1,
            height: 44,
            borderWidth: 1.5,
            borderColor: colors.borderStrong,
            paddingHorizontal: 8,
            color: colors.onSurface,
          }}
        />

        <Pressable
          onPress={() => setCalendarField(field)}
          style={{
            width: 44,
            height: 44,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 1.5,
            borderColor: colors.borderStrong,
          }}
        >
          <Text style={{ fontSize: 19 }}>📅</Text>
        </Pressable>
      </View>

      <View style={{ flexDirection: "row", gap: 5, marginTop: 6 }}>
        <Pressable
          onPress={() => changeDate(field, -1)}
          style={{
            flex: 1,
            minHeight: 34,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 1,
            borderColor: colors.borderStrong,
          }}
        >
          <Text style={{ color: colors.onSurface, fontWeight: "800" }}>
            − 1 DAY
          </Text>
        </Pressable>

        <Pressable
          onPress={() => changeDate(field, 1)}
          style={{
            flex: 1,
            minHeight: 34,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 1,
            borderColor: colors.borderStrong,
          }}
        >
          <Text style={{ color: colors.onSurface, fontWeight: "800" }}>
            + 1 DAY
          </Text>
        </Pressable>
      </View>
    </View>
  );

  const renderSummary = (title: string, data: SummaryRow[]) => (
    <View style={{ marginTop: 14 }}>
      <Text
        style={{
          color: colors.onSurface,
          fontSize: 16,
          fontWeight: "900",
          marginBottom: 8,
        }}
      >
        {title}
      </Text>

      <ScrollView horizontal showsHorizontalScrollIndicator>
        <View>
          <View
            style={{
              flexDirection: "row",
              backgroundColor: colors.surfaceInverse,
            }}
          >
            {[
              ["CATEGORY", 112],
              [title.startsWith("SIZE") ? "SIZE" : "GRADE", 100],
              ["OPENING", 82],
              ["PRODUCTION", 82],
              ["PURCHASE", 82],
              ["SALE", 82],
              ["TRANSFER", 82],
              ["LOSS", 82],
              ["CLOSING", 88],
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

          {data.map((r, i) => (
            <View
              key={`${r.category}-${r.label}`}
              style={{
                flexDirection: "row",
                backgroundColor:
                  i % 2 ? colors.surfaceSecondary : colors.surface,
              }}
            >
              {cell(r.category, 112)}
              {cell(r.label, 100)}
              {cell(num(r.opening_mt), 82, "right")}
              {cell(num(r.production_mt), 82, "right")}
              {cell(num(r.purchase_mt), 82, "right")}
              {cell(num(r.sale_mt), 82, "right")}
              {cell(num(r.transfer_net_mt), 82, "right")}
              {cell(num(r.weight_loss_mt), 82, "right")}
              {cell(num(r.closing_mt), 88, "right")}
            </View>
          ))}
        </View>
      </ScrollView>

      {!data.length && (
        <Text style={{ color: colors.muted, padding: 10 }}>
          No records available.
        </Text>
      )}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <CalendarPicker
        visible={calendarField !== null}
        value={calendarField === "from" ? from : to}
        colors={colors}
        onClose={() => setCalendarField(null)}
        onSelect={value => {
          if (calendarField === "from") setFrom(value);
          if (calendarField === "to") setTo(value);
        }}
      />

      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + spacing.md,
          paddingBottom: insets.bottom + 28,
        }}
      >
        <View
          style={{
            paddingHorizontal: spacing.lg,
            gap: spacing.md,
          }}
        >
          <Text
            style={{
              fontSize: 28,
              fontWeight: "900",
              color: colors.onSurface,
            }}
          >
            STOCK REPORTS
          </Text>

          <Text style={{ color: colors.muted, fontSize: font.sm }}>
            Historical stock by individual item, size, grade and category.
            All figures are in MT.
          </Text>

          <View style={{ flexDirection: "row", gap: 10 }}>
            {dateField("FROM (DD-MM-YYYY)", from, "from", setFrom)}
            {dateField("TO (DD-MM-YYYY)", to, "to", setTo)}
          </View>

          <View style={{ flexDirection: "row", gap: 8 }}>
            {([
              ["TODAY", "today"],
              ["THIS MONTH", "month"],
              ["FROM START", "all"],
            ] as const).map(([label, kind]) => (
              <Pressable
                key={kind}
                onPress={() => quickRange(kind)}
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
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: "800",
                    color: colors.onSurface,
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>

          <Pressable
            onPress={() => applyRange()}
            style={{
              minHeight: 46,
              backgroundColor: colors.brandPrimary,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                color: colors.onBrandPrimary,
                fontWeight: "900",
              }}
            >
              GENERATE REPORT
            </Text>
          </Pressable>

          {reportQuery.isFetching && (
            <View style={{ padding: 20, alignItems: "center" }}>
              <ActivityIndicator size="large" color={colors.brand} />
              <Text style={{ color: colors.muted, marginTop: 10 }}>
                Preparing historical stock report...
              </Text>
            </View>
          )}

          {reportQuery.isError && (
            <View
              style={{
                padding: 12,
                borderWidth: 1,
                borderColor: colors.error,
              }}
            >
              <Text style={{ color: colors.error, fontWeight: "800" }}>
                Report could not be loaded
              </Text>
              <Text style={{ color: colors.onSurface, marginTop: 5 }}>
                {(reportQuery.error as Error).message}
              </Text>
              <Pressable
                onPress={() => reportQuery.refetch()}
                style={{ marginTop: 10 }}
              >
                <Text style={{ color: colors.brandPrimary, fontWeight: "800" }}>
                  RETRY
                </Text>
              </Pressable>
            </View>
          )}

          {report && (
            <>
              <View
                style={{
                  padding: 12,
                  borderWidth: 1,
                  borderColor: report.ledger_reconciled
                    ? colors.success
                    : colors.error,
                  gap: 5,
                }}
              >
                <Text
                  style={{
                    fontWeight: "900",
                    color: report.ledger_reconciled
                      ? colors.success
                      : colors.error,
                  }}
                >
                  {report.ledger_reconciled
                    ? "LEDGER RECONCILIATION PASSED"
                    : "LEDGER RECONCILIATION WARNING"}
                </Text>

                <Text style={{ color: colors.onSurface, fontSize: 12 }}>
                  {report.ledger_note}
                </Text>

                <Text style={{ color: colors.muted, fontSize: 11 }}>
                  Overall current total stock: {num(report.current_stock_mt)} MT
                </Text>
              </View>

              {!!filterDescription && (
                <Text style={{ color: colors.muted, fontSize: 12 }}>
                  Applied History filters: {filterDescription}
                </Text>
              )}

              <Text
                style={{
                  fontSize: 16,
                  fontWeight: "900",
                  color: colors.onSurface,
                }}
              >
                CATEGORY CLOSING TOTALS
              </Text>

              {categories.map(c => (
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
                  <Text
                    style={{
                      color: colors.onSurface,
                      fontWeight: "800",
                      fontVariant: ["tabular-nums"],
                    }}
                  >
                    {num(totals[c])} MT
                  </Text>
                </View>
              ))}

              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  paddingVertical: 12,
                  borderTopWidth: 2,
                  borderColor: colors.onSurface,
                }}
              >
                <Text style={{ color: colors.onSurface, fontWeight: "900" }}>
                  {hasRowFilters ? "FILTERED STOCK TOTAL" : "COMPLETE STOCK TOTAL"}
                </Text>
                <Text style={{ color: colors.onSurface, fontWeight: "900" }}>
                  {num(grandTotal)} MT
                </Text>
              </View>

              {renderSummary("SIZE-WISE SUMMARY", sizeRows)}
              {renderSummary("GRADE-WISE SUMMARY", gradeRows)}

              <Text
                style={{
                  color: colors.onSurface,
                  fontSize: 16,
                  fontWeight: "900",
                  marginTop: 10,
                }}
              >
                ITEM-WISE DETAILS ({rows.length} rows)
              </Text>

              <Text style={{ color: colors.muted, fontSize: 11 }}>
                Non-zero closing balances and negative balances are included.
                Scroll horizontally for all columns and vertically through
                the items.
              </Text>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator
                nestedScrollEnabled
              >
                <ScrollView
                  style={{ maxHeight: 460 }}
                  nestedScrollEnabled
                  stickyHeaderIndices={[0]}
                  showsVerticalScrollIndicator
                >
                  {tableHeader}
                  {rows.map(renderItemRow)}

                  {!rows.length && (
                    <Text style={{ padding: 18, color: colors.muted }}>
                      No non-zero stock rows for this period.
                    </Text>
                  )}

                  <View
                    style={{
                      flexDirection: "row",
                      backgroundColor: colors.surfaceSecondary,
                    }}
                  >
                    {cell("GRAND TOTAL", 814)}
                    {cell(num(grandTotal), 88, "right")}
                  </View>
                </ScrollView>
              </ScrollView>

              <View
                style={{
                  flexDirection: "row",
                  gap: 10,
                  marginTop: 10,
                }}
              >
                <Pressable
                  onPress={exportExcel}
                  disabled={excelLoading}
                  style={{
                    flex: 1,
                    minHeight: 46,
                    justifyContent: "center",
                    alignItems: "center",
                    backgroundColor: colors.brandPrimary,
                    opacity: excelLoading ? 0.65 : 1,
                  }}
                >
                  {excelLoading ? (
                    <ActivityIndicator color={colors.onBrandPrimary} />
                  ) : (
                    <Text
                      style={{
                        color: colors.onBrandPrimary,
                        fontWeight: "900",
                      }}
                    >
                      EXPORT EXCEL
                    </Text>
                  )}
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
                  <Text
                    style={{
                      color: colors.onSurface,
                      fontWeight: "900",
                    }}
                  >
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
