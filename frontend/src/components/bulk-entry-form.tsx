import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView, KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { fromDMY, toDMY, api, CATEGORY_LABELS, fmtMT, gradeKey, StockItem } from "@/src/api";
import { Field, PrimaryButton, Segmented } from "@/src/components/form";
import { DateField } from "@/src/components/date-field";
import { Extracted, PhotoScan } from "@/src/components/photo-scan";
import { useToast } from "@/src/components/toast";
import { useDuplicateEntry } from "@/src/components/use-duplicate-entry";
import { parseSize, sizeSearchKey, dimensionKey, sameSize } from "@/src/utils/size";
import { useCan } from "@/src/perms";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

type EntryType = "production" | "purchase" | "sale";
type Row = { key: number; item: StockItem | null; size: string; grade: string; weight: string; note: string; fromScan?: boolean };
const ENTRY_CATEGORIES = ["furnace_loss", "end_cutting", "miss_roll"] as const;
type EntryCategory = typeof ENTRY_CATEGORIES[number];
const CATEGORY_WEIGHT_LABELS: Record<EntryCategory, string> = {
  end_cutting: "END CUTTING",
  furnace_loss: "WEIGHT LOSS",
  miss_roll: "MISS ROLL",
};

export const todayEntryDate = () => {
  const d = new Date();
  return toDMY(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
};
const num = (s: string) => (s.trim() ? Number(s.trim().replace(",", ".")) : NaN);
let nextKey = 1;
const newRow = (): Row => ({ key: nextKey++, item: null, size: "", grade: "", weight: "", note: "" });
const hasInput = (r: Row) => r.item || r.size.trim() || r.grade.trim() || r.weight.trim() || r.note.trim();

export function BulkEntryForm({ embedded = false, initialType, onSaved, headerDate }: {
  embedded?: boolean;
  initialType?: string;
  onSaved?: () => void;
  headerDate?: { value: string; onChangeText: (value: string) => void };
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const duplicateEntry = useDuplicateEntry();
  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/stock"));
  const can = useCan();
  // Inputters always see balances while typing; staff without View stock read them from /catalog.
  const showBal = can("view_stock");
  const types = (["production", "purchase", "sale"] as EntryType[]).filter((t) => can(t));
  const stock = useQuery({
    queryKey: ["stock", showBal ? "all" : "catalog"],
    queryFn: () => api<StockItem[]>(showBal ? "/stock" : "/catalog"),
  });

  const [type, setType] = useState<EntryType>(types.includes(initialType as EntryType) ? (initialType as EntryType) : (types[0] ?? "production"));
  const [localDate, setLocalDate] = useState(todayEntryDate);
  const date = headerDate?.value ?? localDate;
  const setDate = headerDate?.onChangeText ?? setLocalDate;
  const [rows, setRows] = useState<Row[]>(() => [newRow(), newRow(), newRow()]);
  const [categoryWeights, setCategoryWeights] = useState<Partial<Record<EntryCategory, string>>>({});
  const [focus, setFocus] = useState<{ key: number; field: "size" | "grade" } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const update = (key: number, patch: Partial<Row>) => {
    setError(null);
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };
  // Delay so a tap on a dropdown option registers before the list closes.
  // Only clear if focus is still on the field that blurred (moving size -> grade must not wipe the new focus).
  const blur = (key: number, field: "size" | "grade") =>
    setTimeout(() => setFocus((f) => (f && f.key === key && f.field === field ? null : f)), 400);
  const visibleCategories = ENTRY_CATEGORIES.filter((category) => category !== "furnace_loss" || type === "production");
  const categoryRows = visibleCategories.map((category) => ({
    category,
    weight: categoryWeights[category]?.trim() ?? "",
  })).filter((row) => row.weight);
  const updateCategoryWeight = (category: EntryCategory, weight: string) => {
    setError(null);
    setCategoryWeights((previous) => ({ ...previous, [category]: weight }));
  };
  const rowTotal = rows.reduce((sum, row) => {
    const weight = num(row.weight);
    return sum + (Number.isFinite(weight) && weight > 0 ? weight : 0);
  }, 0);
  const total = rowTotal + categoryRows.filter((row) => row.category !== "furnace_loss").reduce((sum, row) => {
    const weight = num(row.weight);
    return sum + (Number.isFinite(weight) && weight > 0 ? weight : 0);
  }, 0);
  const furnaceLoss = num(categoryWeights.furnace_loss ?? "");
  const rawMaterialConsumed = total + (Number.isFinite(furnaceLoss) ? furnaceLoss : 0);

  const applyExtracted = (d: Extracted) => {
    setError(null);
    if (!d.rows.length) return toast("No entries could be read from the photo. Try a clearer, straight photo.", "error");
    if (d.type && types.includes(d.type)) setType(d.type);
    else if (d.type) toast(`This sheet looks like ${d.type}, which you can't enter — rows kept as ${type}`, "error");
    if (d.date) setDate(toDMY(d.date));
    const key = (g: string) => g.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const fixGrade = (g: string) => allGrades.find((x) => key(x) === key(g)) ?? g;
    const read: Row[] = d.rows.map((x) => ({
      ...newRow(),
      size: x.size,
      grade: fixGrade(x.grade),
      weight: x.weight_mt != null ? String(x.weight_mt) : "",
      fromScan: true,
    }));
    // A new scan replaces rows from the previous scan; rows typed by hand are kept.
    setRows((rs) => [...rs.filter((r) => !r.fromScan && hasInput(r)), ...read]);
    toast(`${d.rows.length} rows read from photo — please check before saving`);
  };

  const allGrades = Array.from(new Set((stock.data ?? []).map((i) => i.grade))).sort();

  // Main-stock balance for a grade: of the typed size if one is typed, else of the whole grade.
  const gradeQty = (r: Row, gr: string) => {
    const p = parseSize(r.size);
    const k = gradeKey(gr);
    return (stock.data ?? [])
      .filter((i) => i.category === "main" && gradeKey(i.grade) === k && (!p || sameSize(i, p)))
      .reduce((s, i) => s + i.weight_mt, 0);
  };

  const sizeSuggestions = (r: Row) => {
    const q = sizeSearchKey(r.size);
    if (!q) return [];
    const g = gradeKey(r.grade);
    return (stock.data ?? [])
      .filter((i) => dimensionKey(i).includes(q) && (!g || gradeKey(i.grade).includes(g)))
      .sort((a, b) => Number(!dimensionKey(a).startsWith(q)) - Number(!dimensionKey(b).startsWith(q)))
      .slice(0, 6);
  };
  const gradeSuggestions = (r: Row) => {
    const p = parseSize(r.size);
    const forSize = new Set(
      (stock.data ?? []).filter((i) => p && sameSize(i, p)).map((i) => i.grade),
    );
    const qk = gradeKey(r.grade);
    return allGrades
      .filter((x) => (!qk ? forSize.has(x) || forSize.size === 0 : gradeKey(x).includes(qk) && r.grade.trim().toUpperCase() !== x))
      .sort((a, b) => Number(!forSize.has(a)) - Number(!forSize.has(b)))
      .slice(0, 6);
  };

  const save = async () => {
    setError(null);
    if (!types.includes(type)) return setError("You do not have permission to enter this type. Ask the owner.");
    const isoDate = fromDMY(date);
    if (!isoDate) return setError("Date must be DD-MM-YYYY (e.g. 27-10-2026).");
    const used = rows.filter(hasInput);
    if (!used.length && !categoryRows.length) return setError("Add at least one row or category weight.");
    for (const [i, r] of rows.entries()) {
      if (!hasInput(r)) continue;
      if (!r.item && !parseSize(r.size)) return setError(`Row ${i + 1}: enter width x thickness, optionally x length (e.g. 1250x8x6000).`);
      if (!r.item && !r.grade.trim()) return setError(`Row ${i + 1}: enter grade.`);
      if (!Number.isFinite(num(r.weight)) || !(num(r.weight) > 0)) return setError(`Row ${i + 1}: enter weight in MT.`);
    }
    for (const row of categoryRows) {
      const weight = num(row.weight);
      if (!Number.isFinite(weight) || (row.category === "furnace_loss" ? weight === 0 : weight <= 0)) {
        return setError(`${CATEGORY_WEIGHT_LABELS[row.category]}: enter a valid weight in MT.`);
      }
    }
    setSaving(true);
    try {
      const res = await duplicateEntry.save<{ count: number; total_mt: number; furnace_loss_mt?: number; created_products: number; discarded: number }>("/entries/bulk", {
        type,
        date: isoDate,
        rows: [
          ...used.map((r) => ({
            ...(r.item ? { item_id: r.item.item_id } : { size: r.size, grade: r.grade }),
            weight_mt: num(r.weight),
            note: r.note.trim() || null,
          })),
          ...categoryRows.map(({ category, weight }) => ({ category, weight_mt: num(weight) })),
        ],
      });
      if (!res) return;
      qc.invalidateQueries();
      toast(
        (res.count === 0 ? "All duplicate entries discarded; nothing saved" : `${res.count} entries saved · ${fmtMT(res.total_mt)} MT ${type}`) +
          (res.furnace_loss_mt ? ` · ${fmtMT(res.furnace_loss_mt)} MT furnace loss` : "") +
          (res.discarded && res.count > 0 ? ` · ${res.discarded} duplicates discarded` : "") +
          (res.created_products ? ` · ${res.created_products} new product${res.created_products > 1 ? "s" : ""}` : ""),
      );
      if (onSaved) onSaved();
      else goBack();
    } catch (e: any) {
      setError(e.message ?? "Could not save the entries. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const label = type === "production" ? "PRODUCTION" : type === "purchase" ? "PURCHASE" : "SALE";

  return (
    <View style={styles.root} testID="bulk-entry-screen">
      {!embedded && <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable testID="bulk-close-button" onPress={goBack} style={styles.iconBtn} hitSlop={8}>
          <MaterialDesignIcons name="close" size={26} color={colors.onSurface} />
        </Pressable>
        <Text style={styles.title}>{`MULTI ENTRY${types.length === 1 ? ` · ${type.toUpperCase()}` : ""}`}</Text>
      </View>}

      <KeyboardAwareScrollView bottomOffset={96} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form}>
        {can("opening_import") && types.length > 0 && <PhotoScan onResult={applyExtracted} onError={(m) => toast(m, "error")} />}
        {embedded && types.length === 1 && <Text style={styles.th}>{label}</Text>}
        {types.length > 1 && <Segmented
          testPrefix="bulk-type"
          value={type}
          onChange={setType}
          options={(
            [
              { key: "production", label: "+ PRODUCTION" },
              { key: "purchase", label: "+ PURCHASE" },
              { key: "sale", label: "− SALE" },
            ] as { key: EntryType; label: string }[]
          ).filter((o) => types.includes(o.key))}
        />}
        <View style={styles.categoryWeightsRow}>
          {visibleCategories.map((category) => (
            <Field
              key={category}
              label={CATEGORY_WEIGHT_LABELS[category]}
              testID={`bulk-category-${category}-weight`}
              accessibilityLabel={`${CATEGORY_WEIGHT_LABELS[category]} (MT)`}
              value={categoryWeights[category] ?? ""}
              onChangeText={(weight) => updateCategoryWeight(category, weight)}
              keyboardType={category === "furnace_loss" ? "default" : "decimal-pad"}
              placeholder="MT"
              style={styles.categoryWeightInput}
            />
          ))}
        </View>
        {type === "production" && <Text style={styles.furnaceHint}>Furnace loss is recorded in History for reporting only.</Text>}
        {!headerDate && <DateField label="DATE (DD-MM-YYYY)" value={date} onChangeText={setDate} testID="bulk-input-date" />}

        <View style={styles.colHead}>
          <Text style={[styles.colText, { width: 16 }]}>#</Text>
          <Text style={[styles.colText, { flex: 1.3 }]}>SIZE</Text>
          <Text style={[styles.colText, { flex: 1 }]}>GRADE</Text>
          <Text style={[styles.colText, { width: 60 }]}>MT</Text>
          <Text style={[styles.colText, { flex: 1.3 }]}>NOTE</Text>
          <View style={{ width: 32 }} />
        </View>
        {rows.map((r, idx) => {
          const parsed = parseSize(r.size);
          const g = gradeKey(r.grade);
          const match =
            r.item ??
            (parsed && g
              ? (stock.data ?? []).find((i) => i.category === "main" && sameSize(i, parsed) && gradeKey(i.grade) === g)
              : undefined);
          const status = match
            ? `STOCK ${fmtMT(match.weight_mt)} MT · ${CATEGORY_LABELS[match.category]}`
            : parsed && g
              ? "NEW PRODUCT → MAIN"
              : "";
          const showSize = focus?.key === r.key && focus.field === "size";
          const showGrade = focus?.key === r.key && focus.field === "grade";
          const sizeSugs = showSize ? sizeSuggestions(r) : [];
          const gradeSugs = showGrade ? gradeSuggestions(r) : [];
          return (
            <View key={r.key} style={styles.line} testID={`bulk-row-${idx}`}>
              <View style={styles.lineTop}>
                <Text style={styles.idx}>{idx + 1}</Text>
                <TextInput
                  testID={`bulk-row-${idx}-size`}
                  value={r.size}
                  onChangeText={(v) => update(r.key, { size: v, item: null })}
                  onFocus={() => setFocus({ key: r.key, field: "size" })}
                  onBlur={() => blur(r.key, "size")}
                  placeholder="1250x8"
                  placeholderTextColor={colors.muted}
                  autoCapitalize="none"
                  style={[styles.input, { flex: 1.3 }]}
                />
                <TextInput
                  testID={`bulk-row-${idx}-grade`}
                  value={r.grade}
                  onChangeText={(v) => update(r.key, { grade: v, item: null })}
                  onFocus={() => setFocus({ key: r.key, field: "grade" })}
                  onBlur={() => blur(r.key, "grade")}
                  placeholder="Grade"
                  placeholderTextColor={colors.muted}
                  autoCapitalize="characters"
                  style={[styles.input, { flex: 1 }]}
                />
                <TextInput
                  testID={`bulk-row-${idx}-weight`}
                  value={r.weight}
                  onChangeText={(v) => update(r.key, { weight: v })}
                  keyboardType="decimal-pad"
                  placeholder="0.000"
                  placeholderTextColor={colors.muted}
                  style={styles.weightInput}
                />
                <TextInput
                  testID={`bulk-row-${idx}-note`}
                  accessibilityLabel={`Row ${idx + 1} note (optional)`}
                  value={r.note}
                  onChangeText={(note) => update(r.key, { note })}
                  placeholder="Optional"
                  placeholderTextColor={colors.muted}
                  style={styles.noteInput}
                />
                <Pressable
                  testID={`bulk-row-${idx}-remove`}
                  onPress={() => {
                    setError(null);
                    setRows((rs) => (rs.length > 1 ? rs.filter((x) => x.key !== r.key) : [newRow()]));
                  }}
                  style={styles.removeBtn}
                  hitSlop={6}
                >
                  <MaterialDesignIcons name="close" size={20} color={colors.error} />
                </Pressable>
              </View>
              {sizeSugs.length > 0 && (
                <ScrollView style={[styles.dropdown, styles.dropLeft]} nestedScrollEnabled keyboardShouldPersistTaps="handled" testID={`bulk-row-${idx}-size-dropdown`}>
                  {sizeSugs.map((i) => (
                    <Pressable
                      key={i.item_id}
                      testID={`bulk-row-${idx}-size-option-${i.item_id}`}
                      onPress={() => {
                        update(r.key, { item: i, size: dimensionKey(i), grade: i.grade });
                        setFocus(null);
                      }}
                      style={({ pressed }) => [styles.option, pressed && { backgroundColor: colors.surfaceTertiary }]}
                    >
                      <Text style={styles.optSize} numberOfLines={1}>
                        {dimensionKey(i)} <Text style={styles.optMeta}>{i.grade}{i.category !== "main" ? ` · ${CATEGORY_LABELS[i.category]}` : ""}</Text>
                      </Text>
                      <Text style={styles.optQty}>{fmtMT(i.weight_mt)}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              )}
              {gradeSugs.length > 0 && (
                <ScrollView style={[styles.dropdown, styles.dropRight]} nestedScrollEnabled keyboardShouldPersistTaps="handled" testID={`bulk-row-${idx}-grade-dropdown`}>
                  {gradeSugs.map((gr) => (
                    <Pressable
                      key={gr}
                      testID={`bulk-row-${idx}-grade-option-${gr}`}
                      onPress={() => {
                        update(r.key, { grade: gr, item: null });
                        setFocus(null);
                      }}
                      style={({ pressed }) => [styles.option, pressed && { backgroundColor: colors.surfaceTertiary }]}
                    >
                      <Text style={styles.optSize} numberOfLines={1}>{gr}</Text>
                      <Text style={styles.optQty}>{fmtMT(gradeQty(r, gr))}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              )}
              {status ? (
                <View style={styles.lineBottom}>
                  <Text
                    style={[styles.status, match ? styles.stockBadge : { color: colors.brandPrimary }]}
                    numberOfLines={1}
                    testID={`bulk-row-${idx}-status`}
                  >
                    {status}
                  </Text>
                </View>
              ) : null}
            </View>
          );
        })}
        <View style={styles.rowSubtotal}>
          <Text style={styles.totalLabel}>SIZED ROWS SUBTOTAL</Text>
          <Text style={styles.totalVal} testID="bulk-row-subtotal">{fmtMT(rowTotal)} MT</Text>
        </View>
        <Pressable testID="bulk-add-row-button" onPress={() => setRows((rs) => [...rs, newRow()])} style={({ pressed }) => [styles.addRow, pressed && { opacity: 0.7 }]}>
          <MaterialDesignIcons name="plus" size={20} color={colors.onSurface} />
          <Text style={styles.addRowText}>ADD ROW</Text>
        </Pressable>

        <View style={styles.totalBox}>
          <Text style={styles.totalLabel}>TOTAL {label}</Text>
          <Text style={styles.totalVal} testID="bulk-total">{fmtMT(total)} MT</Text>
        </View>
        {type === "production" && (
          <View style={styles.totalBox}>
            <Text style={[styles.totalLabel, styles.rawMaterialLabel]}>TOTAL RAW MATERIAL CONSUMED</Text>
            <Text style={styles.totalVal} testID="bulk-raw-material-total">{fmtMT(rawMaterialConsumed)} MT</Text>
          </View>
        )}
      </KeyboardAwareScrollView>

      <KeyboardStickyView offset={{ opened: insets.bottom }}>
        <View style={[styles.footer, { paddingBottom: (embedded ? 0 : insets.bottom) + spacing.md }]}>
          {error && <Text style={[styles.error, { marginBottom: spacing.sm }]} testID="bulk-error">{error}</Text>}
          <PrimaryButton testID="bulk-save-button" label={`SAVE ALL ${label}`} onPress={save} loading={saving} disabled={types.length === 0} />
        </View>
      </KeyboardStickyView>
      {duplicateEntry.sheet}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.sm, paddingBottom: spacing.sm, borderBottomWidth: 2, borderBottomColor: c.onSurface },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { fontSize: font.xl, fontWeight: "900", color: c.onSurface },
  form: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xl },
  th: { color: c.muted, fontSize: 11, fontWeight: "900", letterSpacing: 1, marginTop: spacing.sm },
  line: { gap: spacing.sm, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: c.border },
  lineTop: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  colHead: { flexDirection: "row", alignItems: "center", gap: spacing.xs, backgroundColor: c.surfaceInverse, paddingVertical: spacing.sm, marginBottom: -spacing.sm },
  colText: { color: c.onSurfaceInverse, fontSize: 10, fontWeight: "900", letterSpacing: 0.5, textAlign: "center" },
  lineBottom: { flexDirection: "row", alignItems: "center", paddingLeft: 20 },
  noteInput: { flex: 1.3, minWidth: 0, height: 48, borderWidth: 1, borderColor: c.borderStrong, paddingHorizontal: 6, fontSize: 13, color: c.onSurface },
  categoryWeightsRow: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  categoryWeightInput: { minWidth: 0, paddingHorizontal: spacing.sm },
  furnaceHint: { color: c.muted, fontSize: font.sm },
  input: { minWidth: 0, height: 48, borderWidth: 2, borderColor: c.onSurface, paddingHorizontal: 6, fontSize: 13, fontFamily: mono, color: c.onSurface, backgroundColor: c.surface },
  dropLeft: { marginLeft: 20, width: "62%" },
  dropRight: { alignSelf: "flex-end", width: "62%", marginRight: 36 },
  stockBadge: { flexGrow: 0, flexShrink: 1, flexBasis: "auto", alignSelf: "flex-start", fontSize: 13, color: c.onSurfaceInverse, backgroundColor: c.surfaceInverse, paddingHorizontal: spacing.sm, paddingVertical: 2, overflow: "hidden" },
  dropdown: { maxHeight: 122, borderWidth: 1.5, borderColor: c.onSurface, backgroundColor: c.surfaceSecondary },
  option: { minHeight: 40, paddingHorizontal: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.sm, borderBottomWidth: 1, borderBottomColor: c.border },
  optSize: { flex: 1, fontSize: 13, fontWeight: "800", color: c.onSurface, fontFamily: mono },
  optMeta: { fontSize: 11, fontWeight: "700", color: c.brandPrimary },
  optQty: { fontSize: 13, fontWeight: "900", color: c.onSurface, fontFamily: mono },
  status: { flex: 1, fontSize: 11, fontWeight: "900", letterSpacing: 0.5 },
  idx: { width: 16, textAlign: "center", fontFamily: mono, fontWeight: "800", color: c.muted },
  weightInput: { width: 60, minWidth: 0, height: 48, borderWidth: 2, borderColor: c.onSurface, paddingHorizontal: 6, fontSize: 13, fontFamily: mono, color: c.onSurface, textAlign: "right" },
  removeBtn: { width: 32, height: 44, alignItems: "center", justifyContent: "center" },
  addRow: { height: 48, borderWidth: 2, borderStyle: "dashed", borderColor: c.onSurface, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  addRowText: { fontWeight: "900", color: c.onSurface, letterSpacing: 1 },
  totalBox: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", backgroundColor: c.brandTertiary, borderWidth: 2, borderColor: c.brandPrimary, padding: spacing.md },
  rowSubtotal: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", backgroundColor: c.brandTertiary, padding: spacing.sm },
  totalLabel: { fontSize: 11, fontWeight: "900", letterSpacing: 1, color: c.onBrandTertiary },
  rawMaterialLabel: { flexShrink: 1, marginRight: spacing.sm },
  totalVal: { fontSize: font.xl, fontWeight: "900", fontFamily: mono, color: c.onBrandTertiary },
  error: { backgroundColor: c.error, color: c.onError, padding: spacing.md, fontWeight: "700" },
  footer: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, backgroundColor: c.surface, borderTopWidth: 2, borderTopColor: c.onSurface },
}));

