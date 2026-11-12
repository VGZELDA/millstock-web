import { resetOnLeave } from "@/src/components/reset-on-leave";
import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { KeyboardAwareScrollView, KeyboardStickyView } from "react-native-keyboard-controller";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { fromDMY, toDMY, api, Category, CATEGORY_LABELS, fmtMT, sizeLabel, StockItem, Transaction } from "@/src/api";
import { Field, PrimaryButton, Segmented } from "@/src/components/form";
import { DateField } from "@/src/components/date-field";
import { ConfirmSheet, EditDeleteButtons } from "@/src/components/confirm-sheet";
import { useToast } from "@/src/components/toast";
import { useDuplicateEntry } from "@/src/components/use-duplicate-entry";
import { useDeleteTxn } from "@/src/components/use-delete-txn";
import { TxnRow } from "@/src/components/txn-row";
import { useCan } from "@/src/perms";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

type Mode = "production" | "purchase" | "sale" | "transfer";
type Dest = "weight_loss" | "none" | "end_cutting" | "under_over" | "main";

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const num = (s: string) => (s.trim() ? Number(s.trim().replace(",", ".")) : NaN);

function ItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/stock"));
  const qc = useQueryClient();
  const toast = useToast();
  const duplicateEntry = useDuplicateEntry();

  const item = useQuery({ queryKey: ["item", id], queryFn: () => api<StockItem>(`/stock/${id}`) });
  const txns = useQuery({ queryKey: ["transactions", "item", id], queryFn: () => api<Transaction[]>(`/transactions?item_id=${id}`) });

  const [weight, setWeight] = useState("");
  const [date, setDate] = useState(toDMY(today()));
  const [note, setNote] = useState("");
  const [dest, setDest] = useState<Dest>("none");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const delTxn = useDeleteTxn();
  const can = useCan();
  const modes = (["production", "purchase", "sale", "transfer"] as Mode[]).filter((m) => can(m));
  const [mode, setMode] = useState<Mode>(modes[0] ?? "production");

  if (item.isLoading || !item.data) {
    return (
      <View style={[styles.root, styles.center]}>
        {item.isError ? (
          <>
            <Text style={styles.muted}>{(item.error as Error).message}</Text>
            <Pressable testID="item-back-button" onPress={() => goBack()} style={styles.outlineBtn}>
              <Text style={styles.outlineBtnText}>GO BACK</Text>
            </Pressable>
          </>
        ) : (
          <ActivityIndicator color={colors.brand} size="large" />
        )}
      </View>
    );
  }

  const it = item.data;
  const w = num(weight);
  const isWeightLoss = mode === "transfer" && dest === "weight_loss";
  const validW = Number.isFinite(w) && (isWeightLoss ? w !== 0 : w > 0);
  const remaining = mode === "sale" && validW ? it.weight_mt - w : it.weight_mt;
  const destOptions: { key: Dest; label: string }[] =
    mode === "sale"
      ? [
          { key: "none", label: "KEEP HERE" },
          ...(["end_cutting", "under_over"] as const).filter((k) => k !== it.category).map((k) => ({ key: k as Dest, label: CATEGORY_LABELS[k].toUpperCase() })),
        ]
      : [
          ...(["main", "end_cutting", "under_over"] as const).filter((k) => k !== it.category).map((k) => ({ key: k as Dest, label: CATEGORY_LABELS[k].toUpperCase() })),
          { key: "weight_loss", label: "WEIGHT LOSS" },
        ];

  const changeMode = (m: Mode) => {
    setMode(m);
    setError(null);
    setDest(m === "transfer" ? (destOptions.length ? ((["main", "end_cutting", "under_over"] as const).filter((k) => k !== it.category)[0] as Dest) : "none") : "none");
  };

  const submit = async () => {
    setError(null);
    if (mode !== "transfer" && !validW) return setError("Enter weight in MT.");
    if (mode === "transfer" && weight && !validW) return setError("Enter a valid weight or leave blank to move the full balance.");
    if (mode === "transfer" && !weight && it.weight_mt === 0) return setError("Balance is 0 — nothing to move.");
    const isoDate = fromDMY(date);
    if ((mode !== "transfer" || dest === "weight_loss") && !isoDate) return setError("Date must be DD-MM-YYYY (e.g. 27-10-2026).");
    setSaving(true);
    try {
      if (mode === "production" || mode === "purchase") {
        const res = await duplicateEntry.save<StockItem | { discarded: true }>(`/stock/${id}/${mode}`, { weight_mt: w, date: isoDate, note: note || null });
        if (!res) return;
        toast("discarded" in res ? "Duplicate entry discarded; nothing saved" : `+${fmtMT(w)} MT ${mode} added`);
      } else if (mode === "sale") {
        const res = await duplicateEntry.save<{ transferred_mt: number; discarded?: boolean }>(`/stock/${id}/sale`, {
          weight_mt: w, date: isoDate, note: note || null, transfer_to: dest === "none" || remaining === 0 ? null : dest,
        });
        if (!res) return;
        toast(
          res.discarded ? "Duplicate entry discarded; nothing saved" : res.transferred_mt !== 0
            ? `Sale ${fmtMT(w)} MT · ${fmtMT(res.transferred_mt)} MT moved to ${CATEGORY_LABELS[dest as Category]}`
            : `Sale of ${fmtMT(w)} MT recorded`,
        );
      } else if (dest === "weight_loss") {
        const res = await duplicateEntry.save<{ lost_mt: number; discarded?: boolean }>(`/stock/${id}/weight-loss`, {
          weight_mt: validW ? w : null, date: isoDate, note: note || null,
        });
        if (!res) return;
        toast(res.discarded ? "Duplicate weight loss discarded; nothing saved" : `${fmtMT(res.lost_mt)} MT weight loss recorded`);
      } else {
        const res = await api<{ transferred_mt: number }>(`/stock/${id}/transfer`, {
          method: "POST",
          body: { to_category: dest, weight_mt: validW ? w : null, note: note || null },
        });
        toast(`${fmtMT(res.transferred_mt)} MT moved to ${CATEGORY_LABELS[dest as Category]}`);
      }
      setWeight("");
      setNote("");
      setDest(mode === "transfer" ? dest : "none");
      qc.invalidateQueries();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const doDelete = async () => {
    try {
      await api(`/stock/${id}`, { method: "DELETE" });
      qc.removeQueries({ queryKey: ["item", id] });
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "item" });
      setConfirmDelete(false);
      toast("Item deleted");
      goBack();
    } catch (e: any) {
      setConfirmDelete(false);
      toast(e.message, "error");
    }
  };

  const submitLabel =
    mode === "production" ? "ADD PRODUCTION" : mode === "purchase" ? "ADD PURCHASE" : mode === "sale" ? "RECORD SALE" : dest === "weight_loss" ? "RECORD WEIGHT LOSS" : "TRANSFER STOCK";

  return (
    <View style={styles.root} testID="item-screen">
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable testID="item-back-button" onPress={() => goBack()} style={styles.iconBtn} hitSlop={8}>
          <MaterialDesignIcons name="arrow-left" size={26} color={colors.onSurface} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.size} testID="item-size">{sizeLabel(it)}</Text>
          <Text style={styles.meta}>
            {it.grade} · {CATEGORY_LABELS[it.category].toUpperCase()}
          </Text>
        </View>
      </View>

      <KeyboardAwareScrollView bottomOffset={96} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: spacing.xl }}>
        <View style={styles.stockBox}>
          <Text style={styles.stockLabel}>CURRENT STOCK</Text>
          <Text style={[styles.stockVal, it.weight_mt < 0 && { color: colors.brand }]} testID="item-current-weight">
            {fmtMT(it.weight_mt)}
            <Text style={styles.stockUnit}> MT</Text>
          </Text>
          <View style={{ marginTop: spacing.md }}>
            <EditDeleteButtons
              testPrefix="item"
              onEdit={can("products_edit") ? () => router.push(`/add-product?id=${id}`) : undefined}
              onDelete={can("products_delete") ? () => setConfirmDelete(true) : undefined}
            />
          </View>
        </View>

        {modes.length > 0 && <View style={styles.form}>
          <Segmented
            testPrefix="mode"
            value={mode}
            onChange={changeMode}
            options={(
              [
                { key: "production", label: "+ PROD" },
                { key: "purchase", label: "+ BUY" },
                { key: "sale", label: "− SALE" },
                { key: "transfer", label: "→ MOVE" },
              ] as { key: Mode; label: string }[]
            ).filter((o) => modes.includes(o.key))}
          />
          <Field
            big
            label={mode === "transfer" ? "WEIGHT (MT) · BLANK = FULL BALANCE" : "WEIGHT (MT)"}
            value={weight}
            onChangeText={(v) => {
              setWeight(v);
              setError(null);
            }}
            keyboardType={isWeightLoss ? "default" : "decimal-pad"}
            placeholder="0.000"
            testID="input-weight"
          />
          {(mode !== "transfer" || dest === "weight_loss") && (
            <DateField label="DATE (DD-MM-YYYY)" value={date} onChangeText={setDate} testID="input-date" />
          )}

          {mode === "sale" && (
            <Animated.View entering={FadeIn} style={styles.transferBox} testID="sale-transfer-section">
              <View style={styles.remRow}>
                <Text style={styles.remLabel}>REMAINING AFTER SALE</Text>
                <Text style={[styles.remVal, remaining < 0 && { color: colors.error }]} testID="sale-remaining-weight">{fmtMT(remaining)} MT</Text>
              </View>
              {remaining !== 0 && (validW || remaining > 0) ? (
                <>
                  {remaining < 0 && (
                    <Text style={styles.transferLabel} testID="sale-exceeds-note">
                      DISPATCH EXCEEDS STOCK — BALANCE WILL BE NEGATIVE
                    </Text>
                  )}
                  <Text style={styles.transferLabel}>
                    {remaining < 0 ? "MOVE NEGATIVE BALANCE TO" : "TRANSFER REMAINING WEIGHT TO"}
                  </Text>
                  <Segmented testPrefix="sale-transfer" value={dest} onChange={setDest} options={destOptions} />
                </>
              ) : null}
            </Animated.View>
          )}
          {mode === "transfer" && (
            <View style={{ gap: spacing.sm }}>
              {it.weight_mt < 0 && (
                <Text style={styles.transferLabel} testID="transfer-negative-note">
                  BALANCE IS NEGATIVE — LEAVE WEIGHT BLANK TO MOVE {fmtMT(it.weight_mt)} MT
                </Text>
              )}
              <Text style={styles.transferLabel}>MOVE TO</Text>
              <Segmented testPrefix="transfer-dest" value={dest} onChange={setDest} options={destOptions} />
              {isWeightLoss && <Text style={styles.transferLabel} testID="weight-loss-note">Positive weight deducts stock. Negative weight adds it back.</Text>}
            </View>
          )}

          <Field label="NOTE (OPTIONAL)" value={note} onChangeText={setNote} placeholder="Heat no., party, shift…" testID="input-note" style={{ fontFamily: undefined, fontSize: font.base }} />

          {error && (
            <Text style={styles.error} testID="item-form-error">
              {error}
            </Text>
          )}
        </View>}

        <Text style={styles.section}>ITEM HISTORY</Text>
        {txns.isLoading ? (
          <ActivityIndicator color={colors.brand} style={{ margin: spacing.lg }} />
        ) : txns.data && txns.data.length > 0 ? (
          txns.data.map((t) => (
            <TxnRow
              key={t.txn_id}
              t={t}
              showItem={false}
              onEdit={can("txn_edit") ? () => router.push(`/txn/${t.txn_id}`) : undefined}
              onDelete={can("txn_edit") ? () => delTxn.ask(t) : undefined}
            />
          ))
        ) : (
          <Text style={[styles.muted, { padding: spacing.lg }]} testID="item-history-empty">No transactions yet</Text>
        )}
      </KeyboardAwareScrollView>

      {modes.length > 0 && <KeyboardStickyView offset={{ opened: insets.bottom }}>
        <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.md }]}>
          <PrimaryButton testID="item-submit-button" label={submitLabel} onPress={submit} loading={saving} />
        </View>
      </KeyboardStickyView>}

      <ConfirmSheet
        visible={confirmDelete}
        title="DELETE ITEM?"
        message={`${sizeLabel(it)} · ${it.grade} (${fmtMT(it.weight_mt)} MT) will be removed. History is kept.`}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={doDelete}
        testPrefix="item-delete"
      />
      {delTxn.sheet}
      {duplicateEntry.sheet}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  center: { alignItems: "center", justifyContent: "center", gap: spacing.md },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.sm,
    borderBottomWidth: 2,
    borderBottomColor: c.onSurface,
  },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  size: { fontSize: font.xl, fontWeight: "900", color: c.onSurface, fontFamily: mono },
  meta: { fontSize: font.sm, fontWeight: "800", color: c.brandPrimary, letterSpacing: 0.5, marginTop: 2 },
  stockBox: { backgroundColor: c.surfaceInverse, padding: spacing.lg },
  stockLabel: { fontSize: 11, fontWeight: "900", letterSpacing: 1.5, color: c.brand },
  stockVal: { fontSize: 44, fontWeight: "900", color: c.onSurfaceInverse, fontFamily: mono, marginTop: spacing.xs },
  stockUnit: { fontSize: font.lg, color: c.muted },
  form: { padding: spacing.lg, gap: spacing.lg },
  transferBox: { borderWidth: 2, borderColor: c.brandPrimary, backgroundColor: c.brandTertiary, padding: spacing.md, gap: spacing.sm },
  remRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  remLabel: { fontSize: 11, fontWeight: "900", letterSpacing: 1, color: c.onBrandTertiary },
  remVal: { fontSize: font.lg, fontWeight: "900", color: c.onBrandTertiary, fontFamily: mono },
  transferLabel: { fontSize: 11, fontWeight: "900", letterSpacing: 1, color: c.onSurfaceTertiary },
  error: { backgroundColor: c.error, color: c.onError, padding: spacing.md, fontWeight: "700" },
  section: {
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 1.5,
    color: c.muted,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderTopWidth: 2,
    borderBottomWidth: 1,
    borderTopColor: c.onSurface,
    borderBottomColor: c.border,
    backgroundColor: c.surfaceSecondary,
  },
  muted: { color: c.muted, fontSize: font.base },
  outlineBtn: { borderWidth: 2, borderColor: c.onSurface, paddingHorizontal: spacing.xl, paddingVertical: spacing.md, alignItems: "center" },
  outlineBtnText: { fontWeight: "800", color: c.onSurface },
  footer: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, backgroundColor: c.surface, borderTopWidth: 2, borderTopColor: c.onSurface },
}));

export default resetOnLeave(ItemScreen);
