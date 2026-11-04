import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CATEGORY_LABELS, fmtMT, MergeStockRequest, sizeLabel, StockItem } from "@/src/api";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

export function MergeStockSheet({ items, onClose, onMerge }: {
  items: StockItem[];
  onClose: () => void;
  onMerge: (request: MergeStockRequest) => Promise<void>;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [targetId, setTargetId] = useState<string | null>(null);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = items.find(item => item.item_id === targetId);
  const totalMilli = items.reduce((sum, item) => sum + Math.round(item.weight_mt * 1000), 0);
  const total = totalMilli / 1000;
  const added = target ? (totalMilli - Math.round(target.weight_mt * 1000)) / 1000 : 0;
  const sources = items.filter(item => item.item_id !== targetId);
  const close = () => { if (!busy) onClose(); };
  const confirm = async () => {
    if (!target || busy) return;
    setBusy(true); setError(null);
    try {
      await onMerge({
        item_ids: items.map(item => item.item_id), target_item_id: target.item_id,
        expected_updated_at: Object.fromEntries(items.map(item => [item.item_id, item.updated_at])),
      });
    } catch (e: any) { setError(e.message ?? "Could not merge these items."); }
    finally { setBusy(false); }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <View style={styles.overlay}>
        <Pressable accessibilityLabel="Close merge" onPress={close} disabled={busy} style={styles.backdrop} />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]} testID="merge-stock-sheet">
          <View style={styles.heading}>
            <Text style={styles.title}>{review ? "CONFIRM MERGE" : "MERGE STOCK"}</Text>
            <Pressable onPress={close} disabled={busy} accessibilityRole="button" accessibilityLabel="Cancel merge" style={styles.close} testID="merge-close-button">
              <MaterialDesignIcons name="close" size={24} color={colors.onSurface} />
            </Pressable>
          </View>
          <Text style={styles.hint}>{review ? "Check the item and balance below before merging." : "Which selected item should receive the combined stock?"}</Text>
          <ScrollView style={styles.content} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.contentInner}>
            {!review ? items.map(item => {
              const active = item.item_id === targetId;
              return (
                <Pressable key={item.item_id} accessibilityRole="radio" accessibilityState={{ checked: active }}
                  testID={`merge-target-${item.item_id}`} onPress={() => setTargetId(item.item_id)}
                  style={[styles.option, active && styles.optionActive]}>
                  <MaterialDesignIcons name={active ? "radiobox-marked" : "radiobox-blank"} size={24} color={active ? colors.brandPrimary : colors.muted} />
                  <View style={styles.itemInfo}>
                    <Text style={styles.itemSize}>{sizeLabel(item)}</Text>
                    <Text style={styles.itemGrade}>{item.grade}</Text>
                  </View>
                  <Text style={styles.amount}>{fmtMT(item.weight_mt)} MT</Text>
                </Pressable>
              );
            }) : target && (
              <>
                <View style={styles.result} testID="merge-result-preview">
                  <Text style={styles.caption}>ITEM TO KEEP · {CATEGORY_LABELS[target.category].toUpperCase()}</Text>
                  <Text style={styles.itemSize}>{sizeLabel(target)}</Text>
                  <Text style={styles.itemGrade}>{target.grade}</Text>
                  <View style={styles.summaryRow}><Text style={styles.hint}>Current balance</Text><Text style={styles.amount}>{fmtMT(target.weight_mt)} MT</Text></View>
                  <View style={styles.summaryRow}><Text style={styles.hint}>From other items</Text><Text style={styles.amount}>{fmtMT(added)} MT</Text></View>
                  <View style={styles.summaryRow}><Text style={styles.itemGrade}>AFTER MERGE</Text><Text style={styles.total} testID="merge-total-preview">{fmtMT(total)} MT</Text></View>
                </View>
                <Text style={styles.hint}>The size, grade and category above will identify the combined stock. The following {sources.length} stock item{sources.length === 1 ? "" : "s"} will be removed:</Text>
                {sources.map(item => <View key={item.item_id} style={styles.source}><Text style={[styles.hint, styles.itemInfo]}>{sizeLabel(item)} · {item.grade}</Text><Text style={styles.amount}>{fmtMT(item.weight_mt)} MT</Text></View>)}
                <Text style={styles.hint}>Past entries are kept with their original labels and linked to the item you keep. Total stock stays the same. This merge cannot be undone from the app.</Text>
              </>
            )}
          </ScrollView>
          {error && <Text accessibilityRole="alert" style={styles.error} testID="merge-error">{error}</Text>}
          {!review && <Text style={styles.caption}>{items.length} ITEMS · COMBINED {fmtMT(total)} MT</Text>}
          <View style={styles.buttons}>
            <Pressable accessibilityRole="button" disabled={busy} testID="merge-cancel-button" style={[styles.button, styles.outline, busy && styles.disabled]}
              onPress={() => { if (review && !error) setReview(false); else close(); }}>
              <Text style={styles.outlineText}>{review && !error ? "BACK" : "CANCEL"}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={!target || busy || !!error} testID={review ? "merge-confirm-button" : "merge-review-button"}
              onPress={() => { if (review) void confirm(); else setReview(true); }}
              style={[styles.button, styles.primary, (!target || busy || !!error) && styles.disabled]}>
              {busy ? <ActivityIndicator color={colors.onBrandPrimary} /> : <Text style={styles.primaryText}>{review ? `MERGE ${items.length} ITEMS` : "CONTINUE"}</Text>}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const useStyles = makeStyles(c => ({
  overlay: { flex: 1, justifyContent: "flex-end", alignItems: "center" },
  backdrop: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0, backgroundColor: c.scrim },
  sheet: { width: "100%", maxWidth: 600, maxHeight: "90%", backgroundColor: c.surface, padding: spacing.lg, gap: spacing.md, borderTopWidth: 4, borderTopColor: c.brandPrimary },
  heading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: font.xl, fontWeight: "900", color: c.onSurface },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  hint: { color: c.onSurfaceSecondary, fontSize: font.sm, lineHeight: 20 },
  content: { flexGrow: 0, flexShrink: 1 },
  contentInner: { gap: spacing.sm },
  option: { minHeight: 72, flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.md, borderWidth: 1, borderColor: c.borderStrong },
  optionActive: { backgroundColor: c.brandTertiary, borderColor: c.brandPrimary, borderWidth: 2 },
  itemInfo: { flex: 1, minWidth: 0 },
  itemSize: { fontSize: font.base, fontWeight: "800", color: c.onSurface },
  itemGrade: { fontSize: font.sm, fontWeight: "900", color: c.onSurface },
  amount: { fontSize: font.sm, fontWeight: "800", color: c.onSurface, fontFamily: mono },
  caption: { color: c.muted, fontSize: 11, fontWeight: "900", letterSpacing: 0.5 },
  result: { borderWidth: 2, borderColor: c.brandPrimary, backgroundColor: c.brandTertiary, padding: spacing.md, gap: spacing.sm },
  summaryRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
  total: { color: c.brandPrimary, fontSize: font.lg, fontWeight: "900", fontFamily: mono },
  source: { flexDirection: "row", gap: spacing.md, paddingVertical: spacing.xs },
  buttons: { flexDirection: "row", gap: spacing.sm },
  button: { flex: 1, minHeight: 50, justifyContent: "center", alignItems: "center", paddingHorizontal: spacing.sm },
  outline: { borderWidth: 2, borderColor: c.onSurface },
  outlineText: { color: c.onSurface, fontWeight: "900", fontSize: font.sm },
  primary: { backgroundColor: c.brandPrimary },
  primaryText: { color: c.onBrandPrimary, fontWeight: "900", fontSize: font.sm },
  disabled: { opacity: 0.45 },
  error: { backgroundColor: c.error, color: c.onError, padding: spacing.md, fontSize: font.sm },
}));
