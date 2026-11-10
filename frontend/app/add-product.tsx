import { resetOnLeave } from "@/src/components/reset-on-leave";
import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { KeyboardAwareScrollView, KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, Category, CATEGORY_LABELS, StockItem } from "@/src/api";
import { Field, PrimaryButton, Segmented } from "@/src/components/form";
import { useToast } from "@/src/components/toast";
import { GradeSuggestions } from "@/src/components/grade-suggestions";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

const num = (s: string) => (s.trim() ? Number(s.trim().replace(",", ".")) : NaN);

function AddProduct() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/stock"));
  const qc = useQueryClient();
  const toast = useToast();
  const grades = useQuery({ queryKey: ["grades"], queryFn: () => api<string[]>("/grades") });

  const [thickness, setThickness] = useState("");
  const [width, setWidth] = useState("");
  const [length, setLength] = useState("");
  const [grade, setGrade] = useState("");
  const [gradeFocus, setGradeFocus] = useState(false);
  const [weight, setWeight] = useState("");
  const [category, setCategory] = useState<Category>("main");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { id } = useLocalSearchParams<{ id?: string }>();
  const editing = !!id;
  const existing = useQuery({ queryKey: ["item", id], queryFn: () => api<StockItem>(`/stock/${id}`), enabled: editing });

  const [loadedId, setLoadedId] = useState<string | null>(null);
  const d = existing.data;
  if (d && loadedId !== d.item_id) {
    setLoadedId(d.item_id);
    setThickness(String(d.thickness));
    setWidth(String(d.width));
    setLength(d.length ? String(d.length) : "");
    setGrade(d.grade);
    setCategory(d.category);
  }

  const submit = async () => {
    setError(null);
    const t = num(thickness);
    const w = num(width);
    const l = length ? num(length) : null;
    const wt = weight ? num(weight) : 0;
    if (!(t > 0) || !(w > 0)) return setError("Enter valid width and thickness (mm).");
    if (length && !(l! > 0)) return setError("Length must be a positive number.");
    if (!grade.trim()) return setError("Enter a grade.");
    if (isNaN(wt) || wt < 0) return setError("Opening weight must be 0 or more.");
    setSaving(true);
    try {
      if (editing) {
        await api(`/stock/${id}`, { method: "PUT", body: { thickness: t, width: w, length: l, grade: grade.trim() } });
      } else {
        await api("/stock", {
          method: "POST",
          body: { thickness: t, width: w, length: l, grade: grade.trim(), category, initial_weight_mt: wt },
        });
      }
      qc.invalidateQueries();
      toast(editing ? "Product updated" : "Product added");
      goBack();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.root} testID="add-product-screen">
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable testID="add-product-close-button" onPress={() => goBack()} style={styles.iconBtn} hitSlop={8}>
          <MaterialDesignIcons name="close" size={26} color={colors.onSurface} />
        </Pressable>
        <Text style={styles.title}>{editing ? "AMEND PRODUCT" : "NEW PRODUCT"}</Text>
      </View>
      <KeyboardAwareScrollView
        bottomOffset={88}
        contentContainerStyle={styles.form}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.section}>SIZE (MM)</Text>
        <View style={styles.row}>
          <Field label="WIDTH" value={width} onChangeText={setWidth} keyboardType="decimal-pad" placeholder="1500" testID="input-width" />
          <Field label="THICKNESS" value={thickness} onChangeText={setThickness} keyboardType="decimal-pad" placeholder="10" testID="input-thickness" />
          <Field label="LENGTH (OPT.)" value={length} onChangeText={setLength} keyboardType="decimal-pad" placeholder="6000" testID="input-length" />
        </View>

        <Field
          label="GRADE"
          value={grade}
          onChangeText={setGrade}
          onFocus={() => setGradeFocus(true)}
          onBlur={() => setTimeout(() => setGradeFocus(false), 400)}
          autoCapitalize="characters"
          placeholder="E250 / IS2062 / SS304"
          testID="input-grade"
        />
        {gradeFocus && (
          <View style={{ marginTop: -spacing.sm }}>
            <GradeSuggestions
              testID="grade-dropdown"
              query={grade}
              grades={grades.data ?? []}
              onPick={(g) => {
                setGrade(g);
                setGradeFocus(false);
              }}
            />
          </View>
        )}

        {!editing && (
          <>
            <Text style={styles.section}>CATEGORY</Text>
            <Segmented
              testPrefix="add-category"
              value={category}
              onChange={setCategory}
              options={(Object.keys(CATEGORY_LABELS) as Category[]).map((k) => ({ key: k, label: CATEGORY_LABELS[k].toUpperCase() }))}
            />

            <Field big label="OPENING STOCK (MT)" value={weight} onChangeText={setWeight} keyboardType="decimal-pad" placeholder="0.000" testID="input-opening-weight" />
          </>
        )}

        {error && (
          <Text style={styles.error} testID="add-product-error">
            {error}
          </Text>
        )}
      </KeyboardAwareScrollView>
      <KeyboardStickyView offset={{ opened: insets.bottom }}>
        <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.md }]}>
          <PrimaryButton testID="add-product-submit-button" label={editing ? "SAVE CHANGES" : "SAVE PRODUCT"} onPress={submit} loading={saving} />
        </View>
      </KeyboardStickyView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.sm,
    borderBottomWidth: 2,
    borderBottomColor: c.onSurface,
  },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { fontSize: font.xl, fontWeight: "900", color: c.onSurface, letterSpacing: 0.5 },
  form: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xl },
  section: { fontSize: 11, fontWeight: "900", letterSpacing: 1.5, color: c.muted, marginBottom: -spacing.sm },
  row: { flexDirection: "row", gap: spacing.sm },
  chipRow: { height: 44, flexGrow: 0, marginTop: -spacing.sm },
  chipRowContent: { gap: spacing.sm, alignItems: "center" },
  chip: { height: 36, flexShrink: 0, paddingHorizontal: spacing.md, justifyContent: "center", borderWidth: 1.5, borderColor: c.borderStrong },
  chipActive: { borderColor: c.brandPrimary, backgroundColor: c.brandTertiary },
  chipText: { fontSize: font.sm, fontWeight: "700", color: c.onSurfaceTertiary },
  error: { backgroundColor: c.error, color: c.onError, padding: spacing.md, fontWeight: "700" },
  footer: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, backgroundColor: c.surface, borderTopWidth: 2, borderTopColor: c.onSurface },
}));

export default resetOnLeave(AddProduct);
