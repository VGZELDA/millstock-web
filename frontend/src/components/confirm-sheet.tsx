import { Modal, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { font, makeStyles, spacing } from "@/src/theme";

export function ConfirmSheet({
  visible,
  title,
  message,
  onCancel,
  onConfirm,
  testPrefix,
}: {
  visible: boolean;
  title: string;
  message: string;
  onCancel: () => void;
  onConfirm: () => void;
  testPrefix: string;
}) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <Pressable style={styles.backdrop} onPress={onCancel}>
        <Pressable style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]} testID={`${testPrefix}-sheet`}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.msg}>{message}</Text>
          <View style={styles.row}>
            <Pressable testID={`${testPrefix}-cancel`} onPress={onCancel} style={[styles.btn, styles.outline]}>
              <Text style={styles.outlineText}>CANCEL</Text>
            </Pressable>
            <Pressable testID={`${testPrefix}-confirm`} onPress={onConfirm} style={[styles.btn, styles.danger]}>
              <Text style={styles.dangerText}>DELETE</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export function EditDeleteButtons({
  onEdit,
  onDelete,
  testPrefix,
  compact,
}: {
  onEdit?: () => void;
  onDelete?: () => void;
  testPrefix: string;
  compact?: boolean;
}) {
  const styles = useStyles();
  if (!onEdit && !onDelete) return null;
  return (
    <View style={[styles.row, compact && styles.rowCompact]}>
      {onEdit && <Pressable
        testID={`${testPrefix}-edit-button`}
        onPress={onEdit}
        hitSlop={compact ? 4 : undefined}
        style={({ pressed }) => [styles.btn, styles.outline, compact && styles.compact, pressed && { opacity: 0.7 }]}
      >
        <Text style={[styles.outlineText, compact && styles.compactText]}>EDIT</Text>
      </Pressable>}
      {onDelete && <Pressable
        testID={`${testPrefix}-delete-button`}
        onPress={onDelete}
        hitSlop={compact ? 4 : undefined}
        style={({ pressed }) => [styles.btn, compact ? [styles.compact, styles.dangerOutline] : styles.danger, pressed && { opacity: 0.7 }]}
      >
        <Text style={[compact ? styles.dangerOutlineText : styles.dangerText, compact && styles.compactText]}>DELETE</Text>
      </Pressable>}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  backdrop: { flex: 1, backgroundColor: c.scrim, justifyContent: "flex-end" },
  sheet: { backgroundColor: c.surface, padding: spacing.lg, gap: spacing.md, borderTopWidth: 4, borderTopColor: c.error },
  title: { fontSize: font.xl, fontWeight: "900", color: c.onSurface },
  msg: { color: c.muted, fontSize: font.base },
  row: { flexDirection: "row", gap: spacing.sm },
  btn: { flex: 1, height: 48, alignItems: "center", justifyContent: "center" },
  compact: { flex: 0, height: 36, minWidth: 84, paddingHorizontal: spacing.md, borderWidth: 1.5 },
  rowCompact: { justifyContent: "flex-end" },
  compactText: { fontSize: font.sm },
  dangerOutline: { borderColor: c.error, backgroundColor: c.surface },
  dangerOutlineText: { fontWeight: "800", color: c.error, letterSpacing: 0.5 },
  outline: { borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface },
  outlineText: { fontWeight: "800", color: c.onSurface, letterSpacing: 0.5 },
  danger: { backgroundColor: c.error },
  dangerText: { fontWeight: "800", color: c.onError, letterSpacing: 0.5 },
}));
