import { resetOnLeave } from "@/src/components/reset-on-leave";
import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Modal, Pressable, Text, View } from "react-native";
import { KeyboardAwareScrollView, KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { fromDMY, toDMY, api, CATEGORY_LABELS, fmtMT, Transaction } from "@/src/api";
import { Field, PrimaryButton, Segmented } from "@/src/components/form";
import { DateField } from "@/src/components/date-field";
import { useToast } from "@/src/components/toast";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

const num = (s: string) => (s.trim() ? Number(s.trim().replace(",", ".")) : NaN);
const TYPE_LABEL = { production: "PRODUCTION", purchase: "PURCHASE", sale: "SALE", transfer: "TRANSFER", opening: "OPENING STOCK", weight_loss: "WEIGHT LOSS" } as const;

function AmendTxn() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/stock"));
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["txn", id], queryFn: () => api<Transaction>(`/transactions/${id}`) });

  const [weight, setWeight] = useState("");
  const [adjustment, setAdjustment] = useState("");
  const [weightMode, setWeightMode] = useState<"set" | "adjust">("set");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const [loadedId, setLoadedId] = useState<string | null>(null);
  if (q.data && loadedId !== q.data.txn_id) {
    setLoadedId(q.data.txn_id);
    setWeight(String(q.data.weight_mt));
    setAdjustment("");
    setWeightMode("set");
    setDate(toDMY(q.data.date));
    setNote(q.data.note ?? "");
  }

  const done = (msg: string) => {
    qc.removeQueries({ queryKey: ["txn", id] });
    qc.invalidateQueries({ predicate: (x) => x.queryKey[0] !== "txn" });
    toast(msg);
    goBack();
  };

  const t = q.data;
  const furnaceLoss = t?.item_id === "furnace_loss_report";
  const adjusting = weightMode === "adjust";
  const allowNeg = t?.type === "transfer" || t?.type === "opening" || t?.type === "weight_loss";
  const enteredAdjustment = num(adjustment);
  const adjustmentThousandths = Math.sign(enteredAdjustment) * Math.round(Math.abs(enteredAdjustment) * 1000);
  const save = async () => {
    const w = num(weight);
    if (adjusting && (!Number.isFinite(adjustmentThousandths) || adjustmentThousandths === 0)) {
      return setError("Enter a nonzero adjustment in MT, such as +0.500 or -0.500.");
    }
    if (!adjusting && (!Number.isFinite(w) || w === 0 || (!allowNeg && w < 0))) {
      return setError("Enter weight in MT.");
    }
    const isoDate = fromDMY(date);
    if (!isoDate) return setError("Date must be DD-MM-YYYY (e.g. 27-10-2026).");
    setSaving(true);
    setError(null);
    try {
      const weightChange = adjusting ? { weight_delta_mt: enteredAdjustment } : { weight_mt: w };
      await api(`/transactions/${id}`, { method: "PUT", body: { ...weightChange, date: isoDate, note: note || null } });
      done(furnaceLoss ? "Furnace loss amended" : "Entry amended, stock adjusted");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    try {
      await api(`/transactions/${id}`, { method: "DELETE" });
      setConfirm(false);
      done(furnaceLoss ? "Furnace loss deleted" : "Entry deleted, stock reversed");
    } catch (e: any) {
      setConfirm(false);
      toast(e.message, "error");
    }
  };

  return (
    <View style={styles.root} testID="amend-txn-screen">
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable testID="amend-close-button" onPress={() => goBack()} style={styles.iconBtn} hitSlop={8}>
          <MaterialDesignIcons name="close" size={26} color={colors.onSurface} />
        </Pressable>
        <Text style={styles.title}>AMEND ENTRY</Text>
      </View>
      {!t ? (
        <View style={styles.center}>
          {q.isError ? <Text style={styles.muted}>{(q.error as Error).message}</Text> : <ActivityIndicator color={colors.brand} size="large" />}
        </View>
      ) : (
        <>
          <KeyboardAwareScrollView bottomOffset={96} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form}>
            <View style={styles.info}>
              <Text style={styles.infoType}>{furnaceLoss ? "FURNACE LOSS" : TYPE_LABEL[t.type]}</Text>
              <Text style={styles.infoItem}>
                {t.size_label} · {t.grade}
              </Text>
              <Text style={styles.muted}>
                {furnaceLoss ? "Production report" : CATEGORY_LABELS[t.category]}
                {t.to_category ? ` → ${CATEGORY_LABELS[t.to_category]}` : ""} · by {t.user_name}
              </Text>
            </View>
            <Segmented<"set" | "adjust">
              options={[
                { key: "set", label: "SET WEIGHT" },
                { key: "adjust", label: "ADJUST BY AMOUNT" },
              ]}
              value={weightMode}
              onChange={(mode) => { setWeightMode(mode); setError(null); }}
              testPrefix="amend-weight-mode"
            />
            {adjusting ? (
              <>
                <Field big label="ADJUSTMENT (MT)" value={adjustment} onChangeText={(v) => { setAdjustment(v); setError(null); }} keyboardType="default" placeholder="+0.500 or -0.500" testID="amend-input-adjustment" />
                {Number.isFinite(adjustmentThousandths) && adjustmentThousandths !== 0 && (
                  <Text style={styles.muted} testID="amend-weight-preview">
                    New entry weight: {fmtMT((Math.round(t.weight_mt * 1000) + adjustmentThousandths) / 1000)} MT
                  </Text>
                )}
              </>
            ) : (
              <Field big label="WEIGHT (MT)" value={weight} onChangeText={(v) => { setWeight(v); setError(null); }} keyboardType={allowNeg ? "default" : "decimal-pad"} testID="amend-input-weight" />
            )}
            <DateField label="DATE (DD-MM-YYYY)" value={date} onChangeText={setDate} testID="amend-input-date" />
            <Field label="NOTE (OPTIONAL)" value={note} onChangeText={setNote} testID="amend-input-note" style={{ fontFamily: undefined, fontSize: font.base }} />
            <Text style={styles.muted}>{furnaceLoss ? "This entry is for production reporting." : `Stock is adjusted automatically by the difference (original ${fmtMT(t.weight_mt)} MT).`}</Text>
            {error && <Text style={styles.error} testID="amend-error">{error}</Text>}
          </KeyboardAwareScrollView>
          <KeyboardStickyView offset={{ opened: insets.bottom }}>
            <View style={[styles.footer, styles.footerRow, { paddingBottom: insets.bottom + spacing.md }]}>
              <View style={{ flex: 1 }}>
                <PrimaryButton testID="amend-save-button" label="SAVE" onPress={save} loading={saving} />
              </View>
              <Pressable testID="amend-delete-footer-button" onPress={() => setConfirm(true)} style={({ pressed }) => [styles.delBtn, pressed && { opacity: 0.8 }]}>
                <Text style={styles.delText}>DELETE</Text>
              </Pressable>
            </View>
          </KeyboardStickyView>
        </>
      )}

      <Modal visible={confirm} transparent animationType="fade" onRequestClose={() => setConfirm(false)}>
        <Pressable style={styles.backdrop} onPress={() => setConfirm(false)}>
          <Pressable style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]} testID="amend-delete-sheet">
            <Text style={styles.sheetTitle}>DELETE ENTRY?</Text>
            <Text style={styles.muted}>{furnaceLoss ? "This removes the furnace loss from History." : "Its effect on stock will be reversed."}</Text>
            <View style={styles.sheetRow}>
              <Pressable testID="amend-delete-cancel" onPress={() => setConfirm(false)} style={[styles.sheetBtn, styles.outlineBtn]}>
                <Text style={styles.outlineBtnText}>CANCEL</Text>
              </Pressable>
              <Pressable testID="amend-delete-confirm" onPress={remove} style={[styles.sheetBtn, { backgroundColor: colors.error }]}>
                <Text style={{ color: colors.onError, fontWeight: "800" }}>DELETE</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.sm, paddingBottom: spacing.sm, borderBottomWidth: 2, borderBottomColor: c.onSurface },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { fontSize: font.xl, fontWeight: "900", color: c.onSurface },
  form: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xl },
  info: { backgroundColor: c.surfaceSecondary, padding: spacing.md, gap: 2, borderLeftWidth: 4, borderLeftColor: c.brand },
  infoType: { fontSize: 11, fontWeight: "900", letterSpacing: 1, color: c.brandPrimary },
  infoItem: { fontSize: font.lg, fontWeight: "800", color: c.onSurface, fontFamily: mono },
  muted: { color: c.muted, fontSize: font.sm },
  error: { backgroundColor: c.error, color: c.onError, padding: spacing.md, fontWeight: "700" },
  footer: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, backgroundColor: c.surface, borderTopWidth: 2, borderTopColor: c.onSurface },
  footerRow: { flexDirection: "row", gap: spacing.sm },
  delBtn: { flex: 1, height: 56, backgroundColor: c.error, alignItems: "center", justifyContent: "center" },
  delText: { color: c.onError, fontWeight: "900", fontSize: font.lg, letterSpacing: 1 },
  backdrop: { flex: 1, backgroundColor: c.scrim, justifyContent: "flex-end" },
  sheet: { backgroundColor: c.surface, padding: spacing.lg, gap: spacing.md, borderTopWidth: 4, borderTopColor: c.error },
  sheetTitle: { fontSize: font.xl, fontWeight: "900", color: c.onSurface },
  sheetRow: { flexDirection: "row", gap: spacing.md, marginTop: spacing.sm },
  sheetBtn: { flex: 1, height: 52, alignItems: "center", justifyContent: "center" },
  outlineBtn: { borderWidth: 2, borderColor: c.onSurface },
  outlineBtnText: { fontWeight: "800", color: c.onSurface },
}));

export default resetOnLeave(AmendTxn);
