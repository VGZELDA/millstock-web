import { resetOnLeave } from "@/src/components/reset-on-leave";
import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as DocumentPicker from "expo-document-picker";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, API_BASE, Category, getApiToken } from "@/src/api";
import { Field, PrimaryButton } from "@/src/components/form";
import { Extracted, PhotoScan } from "@/src/components/photo-scan";
import { GradeSuggestions } from "@/src/components/grade-suggestions";
import { useToast } from "@/src/components/toast";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";
import { uploadForm } from "@/src/utils/upload";

type Result = { created: number; updated: number; skipped: { row: number; reason: string }[] };
type PhotoRow = { key: number; size: string; grade: string; weight: string; category: Category };
const CAT_SHORT: Record<Category, string> = { main: "M", end_cutting: "EC", under_over: "U/O", miss_roll: "MR" };
const CAT_NEXT: Record<Category, Category> = { main: "end_cutting", end_cutting: "under_over", under_over: "miss_roll", miss_roll: "main" };
let rowKey = 1;

const SAMPLE = [
  ["Size", "Grade", "Weight (MT)", "Category"],
  ["1250x8", "E250", "45.500", "Main"],
  ["1500*10", "IS2062", "30", "End Cutting"],
  ["1250 X 6", "E350", "4.250", "Under/Over"],
  ["", "", "2.000", "Miss Roll"],
];

function ImportStock() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const [file, setFile] = useState<DocumentPicker.DocumentPickerAsset | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [photoRows, setPhotoRows] = useState<PhotoRow[]>([]);
  const [gradeFocusKey, setGradeFocusKey] = useState<number | null>(null);
  const grades = useQuery({ queryKey: ["grades"], queryFn: () => api<string[]>("/grades") });
  const [lumpEc, setLumpEc] = useState("");
  const [lumpUo, setLumpUo] = useState("");
  const [lumpMr, setLumpMr] = useState("");

  const saveLump = async () => {
    setError(null);
    const rows = (
      [
        ["end_cutting", lumpEc],
        ["under_over", lumpUo],
        ["miss_roll", lumpMr],
      ] as [Category, string][]
    )
      .filter(([, v]) => v.trim())
      .map(([category, v]) => ({ size: "", grade: "", weight_mt: Number(v.replace(",", ".")), category }));
    if (!rows.length) return setError("Enter at least one stock total.");
    if (rows.some((r) => !Number.isFinite(r.weight_mt) || r.weight_mt < 0)) return setError("Enter a valid weight.");
    setBusy(true);
    try {
      const res = await api<Result>("/stock/import-rows", { method: "POST", body: { rows } });
      qc.invalidateQueries();
      if (res.skipped.length) {
        setError(res.skipped.map(({ row, reason }) => `Row ${row}: ${reason}`).join("; "));
        return;
      }
      setResult(res);
      toast("Totals saved");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const updRow = (key: number, patch: Partial<PhotoRow>) => {
    setError(null);
    setPhotoRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const applyPhoto = (d: Extracted) => {
    setError(null);
    if (!d.rows.length) return toast("No stock lines could be read from the photo. Try a clearer, straight photo.", "error");
    setFile(null);
    setPhotoRows(
      d.rows.map((x) => ({
        key: rowKey++,
        size: x.size,
        grade: x.grade,
        weight: x.weight_mt != null ? String(x.weight_mt) : "",
        category: x.category ?? "main",
      })),
    );
    toast(`${d.rows.length} rows read — please check before saving`);
  };

  const savePhotoRows = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await api<Result>("/stock/import-rows", {
        method: "POST",
        body: {
          rows: photoRows.map((r) => {
            const w = Number(r.weight.trim().replace(/,/g, ""));
            return { size: r.size, grade: r.grade, weight_mt: r.weight.trim() && Number.isFinite(w) ? w : null, category: r.category };
          }),
        },
      });
      qc.invalidateQueries();
      const saved = res.created + res.updated;
      if (res.skipped.length) {
        // Keep the rows that could not be saved so they can be fixed without scanning again.
        const bad = res.skipped.map((s) => photoRows[s.row - 1]).filter(Boolean);
        setPhotoRows(bad);
        setError(
          `${saved} row${saved === 1 ? "" : "s"} saved. Fix and save the remaining ${bad.length}: ` +
            res.skipped.map((s, i) => `row ${i + 1} – ${s.reason}`).join("; "),
        );
        toast(saved ? `${saved} rows saved, ${bad.length} need fixing` : "No rows saved — please fix the rows", saved ? "success" : "error");
      } else {
        setResult(res);
        setPhotoRows([]);
        toast(`Opening stock saved: ${res.created} new, ${res.updated} replaced`);
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const pick = async () => {
    setError(null);
    const res = await DocumentPicker.getDocumentAsync({
      type: [
        "text/csv",
        "text/comma-separated-values",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.ms-excel",
        "*/*",
      ],
      copyToCacheDirectory: true,
    });
    if (!res.canceled && res.assets?.[0]) {
      setFile(res.assets[0]);
      setPhotoRows([]);
      setResult(null);
    }
  };

  const upload = async () => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".csv") && !lower.endsWith(".xlsx") && !lower.endsWith(".xlsm"))
      return setError("Please pick an Excel (.xlsx) or CSV file.");
    setBusy(true);
    setError(null);
    try {
      const resp = await uploadForm(`${API_BASE}/stock/import`, {
        files: { file: { uri: file.uri, name: file.name, mimeType: file.mimeType ?? undefined } },
        headers: { Authorization: `Bearer ${getApiToken()}` },
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Import failed");
      setResult(data);
      qc.invalidateQueries();
      toast(`Imported: ${data.created} new, ${data.updated} replaced`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root} testID="import-stock-screen">
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable testID="import-close-button" onPress={() => router.back()} style={styles.iconBtn} hitSlop={8}>
          <MaterialDesignIcons name="close" size={26} color={colors.onSurface} />
        </Pressable>
        <Text style={styles.title}>IMPORT OPENING STOCK</Text>
      </View>
      <KeyboardAwareScrollView bottomOffset={96} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        {!result && (
          <>
            <PhotoScan onResult={applyPhoto} onError={(m) => toast(m, "error")} />
            {photoRows.length > 0 && (
              <View style={{ gap: spacing.xs }} testID="photo-rows">
                <Text style={styles.section}>ROWS READ FROM PHOTO · CHECK BEFORE SAVING</Text>
                <View style={styles.prHead}>
                  <Text style={[styles.prHeadText, { flex: 1.3 }]}>SIZE (W x T)</Text>
                  <Text style={[styles.prHeadText, { flex: 1 }]}>GRADE</Text>
                  <Text style={[styles.prHeadText, { width: 64 }]}>MT</Text>
                  <Text style={[styles.prHeadText, { width: 40 }]}>CAT</Text>
                  <View style={{ width: 28 }} />
                </View>
                {photoRows.map((r, idx) => (
                  <View key={r.key} style={{ gap: spacing.xs }}>
                  <View style={styles.prRow} testID={`photo-row-${idx}`}>
                    <TextInput testID={`photo-row-${idx}-size`} value={r.size} onChangeText={(v) => updRow(r.key, { size: v })} style={[styles.prInput, { flex: 1.3 }]} autoCapitalize="none" />
                    <TextInput
                      testID={`photo-row-${idx}-grade`}
                      value={r.grade}
                      onChangeText={(v) => updRow(r.key, { grade: v })}
                      onFocus={() => setGradeFocusKey(r.key)}
                      onBlur={() => setTimeout(() => setGradeFocusKey((k) => (k === r.key ? null : k)), 400)}
                      style={[styles.prInput, { flex: 1 }]}
                      autoCapitalize="characters"
                    />
                    <TextInput testID={`photo-row-${idx}-weight`} value={r.weight} onChangeText={(v) => updRow(r.key, { weight: v })} style={[styles.prInput, { width: 64, textAlign: "right" }]} keyboardType="decimal-pad" />
                    <Pressable testID={`photo-row-${idx}-category`} onPress={() => updRow(r.key, { category: CAT_NEXT[r.category] })} style={styles.prCat}>
                      <Text style={styles.prCatText}>{CAT_SHORT[r.category]}</Text>
                    </Pressable>
                    <Pressable testID={`photo-row-${idx}-remove`} onPress={() => {
                      setError(null);
                      setPhotoRows((rs) => rs.filter((x) => x.key !== r.key));
                    }} style={styles.prRemove} hitSlop={6}>
                      <MaterialDesignIcons name="close" size={18} color={colors.error} />
                    </Pressable>
                  </View>
                  {gradeFocusKey === r.key && (
                    <GradeSuggestions
                      testID={`photo-row-${idx}-grade-dropdown`}
                      query={r.grade}
                      grades={grades.data ?? []}
                      onPick={(g) => {
                        updRow(r.key, { grade: g });
                        setGradeFocusKey(null);
                      }}
                    />
                  )}
                  </View>
                ))}
                <Text style={styles.hint}>Tap CAT to switch Main → End Cutting → Under/Over → Miss Roll.</Text>
              </View>
            )}
            <Text style={[styles.section, { marginTop: spacing.sm }]}>CATEGORY TOTALS (NO SIZE NEEDED)</Text>
            <View style={styles.lumpRow}>
              <View style={{ flex: 1 }}>
                <Field label="END CUTTING MT" value={lumpEc} onChangeText={setLumpEc} keyboardType="decimal-pad" placeholder="0.000" testID="lump-end-cutting-input" />
              </View>
              <View style={{ flex: 1 }}>
                <Field label="UNDER/OVER MT" value={lumpUo} onChangeText={setLumpUo} keyboardType="decimal-pad" placeholder="0.000" testID="lump-under-over-input" />
              </View>
              <View style={{ flex: 1 }}>
                <Field label="MISS ROLL MT" value={lumpMr} onChangeText={setLumpMr} keyboardType="decimal-pad" placeholder="0.000" testID="lump-miss-roll-input" />
              </View>
            </View>
            <PrimaryButton testID="lump-save-button" label="SAVE TOTALS" onPress={saveLump} loading={busy} />
            <Text style={styles.hint}>Saved as one &quot;Mixed sizes&quot; line in each category. Saving again replaces the total.</Text>
            <Text style={[styles.section, { marginTop: spacing.sm }]}>OR IMPORT A FILE (EXCEL OR CSV)</Text>
        <View style={styles.table} testID="import-sample-table">
          {SAMPLE.map((r, i) => (
            <View key={i} style={[styles.tr, i === 0 && styles.th]}>
              {r.map((c, j) => (
                <Text key={j} style={[styles.td, i === 0 && styles.thText]} numberOfLines={1}>
                  {c}
                </Text>
              ))}
            </View>
          ))}
        </View>
        <Text style={styles.hint}>
          • Size = width then thickness, optionally length. Separators such as x, *, /, -, or spaces are equivalent. Decimals use a dot.{"\n"}• Category is optional (blank = Main).
          {"\n"}• End Cutting / Under-Over rows may leave Size and Grade blank (one total).
          {"\n"}• An existing size + grade in the same category gets its stock REPLACED by the imported weight.
        </Text>

        <Pressable testID="import-pick-file-button" onPress={pick} style={({ pressed }) => [styles.pick, pressed && { opacity: 0.8 }]}>
          <MaterialDesignIcons name={file ? "file-check-outline" : "file-excel-outline"} size={28} color={colors.onSurface} />
          <View style={{ flex: 1 }}>
            <Text style={styles.pickTitle} numberOfLines={1} testID="import-file-name">
              {file ? file.name : "Choose file"}
            </Text>
            <Text style={styles.hint}>{file ? "Tap to choose a different file" : ".xlsx or .csv"}</Text>
          </View>
        </Pressable>
          </>
        )}

        {busy && <ActivityIndicator color={colors.brand} />}

        {result && (
          <View style={styles.result} testID="import-result">
            <View style={styles.resRow}>
              <View style={styles.resCell}>
                <Text style={styles.resVal} testID="import-created-count">{result.created}</Text>
                <Text style={styles.resLabel}>NEW ITEMS</Text>
              </View>
              <View style={styles.resCell}>
                <Text style={styles.resVal} testID="import-updated-count">{result.updated}</Text>
                <Text style={styles.resLabel}>REPLACED</Text>
              </View>
              <View style={styles.resCell}>
                <Text style={[styles.resVal, result.skipped.length > 0 && { color: colors.error }]} testID="import-skipped-count">
                  {result.skipped.length}
                </Text>
                <Text style={styles.resLabel}>SKIPPED</Text>
              </View>
            </View>
            {result.skipped.map((s) => (
              <Text key={s.row} style={styles.skip}>
                Row {s.row}: {s.reason}
              </Text>
            ))}
          </View>
        )}
      </KeyboardAwareScrollView>
      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.md }]}>
        {error && (
          <Text style={[styles.error, { marginBottom: spacing.sm }]} testID="import-error">
            {error}
          </Text>
        )}
        {result ? (
          <PrimaryButton testID="import-done-button" label="DONE" onPress={() => router.back()} />
        ) : photoRows.length > 0 && !file ? (
          <PrimaryButton testID="photo-rows-save-button" label={`SAVE ${photoRows.length} ROWS AS OPENING STOCK`} onPress={savePhotoRows} loading={busy} />
        ) : (
          <PrimaryButton testID="import-upload-button" label="IMPORT STOCK" onPress={upload} loading={busy} disabled={!file} />
        )}
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  prHead: { flexDirection: "row", alignItems: "center", gap: spacing.xs, backgroundColor: c.surfaceInverse, paddingVertical: spacing.xs, paddingHorizontal: spacing.xs },
  prHeadText: { color: c.onSurfaceInverse, fontSize: 10, fontWeight: "900", letterSpacing: 0.5 },
  prRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  prInput: { minWidth: 0, height: 44, borderWidth: 2, borderColor: c.onSurface, paddingHorizontal: 6, fontSize: 13, fontFamily: mono, color: c.onSurface, backgroundColor: c.surface },
  prCat: { width: 40, height: 44, borderWidth: 2, borderColor: c.brandPrimary, backgroundColor: c.brandTertiary, alignItems: "center", justifyContent: "center" },
  prCatText: { fontSize: 11, fontWeight: "900", color: c.onBrandTertiary },
  prRemove: { width: 28, height: 44, alignItems: "center", justifyContent: "center" },
  root: { flex: 1, backgroundColor: c.surface },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.sm, paddingBottom: spacing.sm, borderBottomWidth: 2, borderBottomColor: c.onSurface },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { fontSize: font.lg, fontWeight: "900", color: c.onSurface },
  body: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xl },
  section: { fontSize: 11, fontWeight: "900", letterSpacing: 1.5, color: c.muted },
  table: { borderWidth: 2, borderColor: c.onSurface },
  tr: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: c.border },
  th: { backgroundColor: c.surfaceInverse },
  td: { flex: 1, paddingVertical: spacing.sm, paddingHorizontal: spacing.xs, fontSize: 11, fontFamily: mono, color: c.onSurface },
  thText: { color: c.onSurfaceInverse, fontWeight: "800" },
  hint: { fontSize: font.sm, color: c.muted, lineHeight: 18 },
  pick: { flexDirection: "row", alignItems: "center", gap: spacing.md, borderWidth: 2, borderStyle: "dashed", borderColor: c.onSurface, padding: spacing.lg, backgroundColor: c.surfaceSecondary },
  pickTitle: { fontSize: font.lg, fontWeight: "800", color: c.onSurface },
  error: { backgroundColor: c.error, color: c.onError, padding: spacing.md, fontWeight: "700" },
  result: { borderWidth: 2, borderColor: c.success, padding: spacing.md, gap: spacing.sm },
  resRow: { flexDirection: "row" },
  resCell: { flex: 1, alignItems: "center" },
  resVal: { fontSize: font.xxl, fontWeight: "900", fontFamily: mono, color: c.onSurface },
  resLabel: { fontSize: 10, fontWeight: "900", letterSpacing: 1, color: c.muted },
  skip: { fontSize: font.sm, color: c.error },
  lumpRow: { flexDirection: "row", gap: spacing.sm },
  footer: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, backgroundColor: c.surface, borderTopWidth: 2, borderTopColor: c.onSurface },
}));

export default resetOnLeave(ImportStock);
