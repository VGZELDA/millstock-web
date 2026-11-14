import { Pressable, Text, View } from "react-native";

import { toDMY, CATEGORY_LABELS, fmtMT, Transaction } from "@/src/api";
import { EditDeleteButtons } from "@/src/components/confirm-sheet";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

export function TxnRow({
  t,
  showItem = true,
  onEdit,
  onDelete,
  onSelect,
}: {
  t: Transaction;
  showItem?: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
  onSelect?: () => void;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const furnaceLoss = t.item_id === "furnace_loss_report";
  const meta = {
    production: { label: "PRODUCTION", sign: "+", color: colors.success },
    purchase: { label: "PURCHASE", sign: "+", color: colors.info },
    opening: { label: "OPENING", sign: t.weight_mt >= 0 ? "+" : "", color: colors.warning },
    sale: { label: "SALE", sign: "−", color: colors.error },
    weight_loss: furnaceLoss
      ? { label: "FURNACE LOSS", sign: "", color: colors.warning }
      : { label: "WEIGHT LOSS", sign: t.weight_mt < 0 ? "+" : "−", color: t.weight_mt < 0 ? colors.success : colors.error },
    transfer: { label: "TRANSFER", sign: "→", color: colors.brandPrimary },
  }[t.type];

  return (
    <View style={styles.wrap} testID={`txn-row-${t.txn_id}`}>
      <View style={[styles.bar, { backgroundColor: meta.color }]} />
      <View style={{ flex: 1 }}>
        <Pressable
          onPress={onSelect ?? onEdit}
          disabled={!onSelect && !onEdit}
          style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceSecondary }]}
        >
          <View style={styles.body}>
            <View style={styles.top}>
              <Text style={[styles.type, { color: meta.color }]}>{meta.label}</Text>
              <Text style={styles.date}>{toDMY(t.date)}</Text>
            </View>
            {showItem && !furnaceLoss && (
              <Text style={styles.item}>
                {t.size_label} · {t.grade}
              </Text>
            )}
            <Text style={styles.sub}>
              {furnaceLoss ? "Production report" : CATEGORY_LABELS[t.category]}
              {t.to_category ? ` → ${CATEGORY_LABELS[t.to_category]}` : ""}
              {t.note ? ` · ${t.note}` : ""} · {t.user_name}
            </Text>
          </View>
          <View style={styles.right}>
            <Text style={[styles.weight, { color: meta.color }]}>
              {meta.sign}
              {fmtMT(t.type === "weight_loss" && !furnaceLoss ? Math.abs(t.weight_mt) : t.weight_mt)}
            </Text>
            {!furnaceLoss && <Text style={styles.bal}>BAL {fmtMT(t.balance_after)}</Text>}
          </View>
        </Pressable>
        {(onEdit || onDelete) && (
          <View style={styles.actions}>
            <EditDeleteButtons compact onEdit={onEdit} onDelete={onDelete} testPrefix={`txn-${t.txn_id}`} />
          </View>
        )}
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  wrap: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: c.border, backgroundColor: c.surface },
  row: { flexDirection: "row" },
  bar: { width: 4 },
  body: { flex: 1, paddingVertical: spacing.md, paddingHorizontal: spacing.md, gap: 2 },
  top: { flexDirection: "row", gap: spacing.sm, alignItems: "center" },
  type: { fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  date: { fontSize: 11, color: c.muted, fontFamily: mono },
  item: { fontSize: font.base, fontWeight: "800", color: c.onSurface, fontFamily: mono },
  sub: { fontSize: font.sm, color: c.muted },
  right: { alignItems: "flex-end", justifyContent: "center", paddingRight: spacing.lg },
  weight: { fontSize: font.lg, fontWeight: "800", fontFamily: mono },
  bal: { fontSize: 10, color: c.muted, fontFamily: mono, marginTop: 2 },
  actions: { paddingRight: spacing.lg, paddingBottom: spacing.md },
}));
