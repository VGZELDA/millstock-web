import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, fmtMT, fromDMY, Transaction } from "@/src/api";
import { DateField } from "@/src/components/date-field";
import { PrimaryButton, Segmented } from "@/src/components/form";
import { useToast } from "@/src/components/toast";
import { font, makeStyles, spacing } from "@/src/theme";

type EntryType = "keep" | "production" | "purchase" | "sale";
export const canBulkEditEntry = (t: Transaction) => ["production", "purchase", "sale"].includes(t.type);

export function BulkEditEntries({ entries, onClose, onSaved }: {
  entries: Transaction[]; onClose: () => void; onSaved: () => void;
}) {
  const styles = useStyles(), insets = useSafeAreaInsets(), qc = useQueryClient(), toast = useToast();
  const [date, setDate] = useState("");
  const [type, setType] = useState<EntryType>("keep");
  const [review, setReview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = (!date || !!fromDMY(date)) && (!!date || type !== "keep");
  const delta = entries.reduce((sum, t) => sum + (type === "keep" ? 0 :
    (type === "sale" ? -t.weight_mt : t.weight_mt) - (t.type === "sale" ? -t.weight_mt : t.weight_mt)), 0);
  const cancel = () => { if (!saving) onClose(); };
  const save = async () => {
    if (saving || !valid) return;
    setSaving(true); setError(null);
    try {
      const result = await api<{ updated: number }>("/transactions/bulk-edit", { method: "POST", body: {
        txn_ids: entries.map(t => t.txn_id),
        expected_entries: Object.fromEntries(entries.map(t => [t.txn_id, t])),
        ...(date ? { date: fromDMY(date) } : {}), ...(type !== "keep" ? { type } : {}),
      } });
      await qc.invalidateQueries();
      toast(`${result.updated} entries updated`); onSaved();
    } catch (e: any) { setError(e.message); }
    finally { setSaving(false); }
  };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={cancel}>
      <View style={styles.backdrop}>
        <ScrollView style={styles.sheet} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.lg }]} keyboardShouldPersistTaps="handled" testID="bulk-edit-sheet">
          <Text style={styles.title}>{review ? "REVIEW CHANGES" : "EDIT SELECTED ENTRIES"}</Text>
          <Text style={styles.text}>{entries.length} entries selected · {fmtMT(entries.reduce((sum, t) => sum + t.weight_mt, 0))} MT</Text>
          {review ? <>
            <Text style={styles.text}>Date: {date || "Keep each entry's date"}</Text>
            <Text style={styles.text}>Type: {type === "keep" ? "Keep each entry's type" : `Set all selected entries to ${type.toUpperCase()}`}</Text>
            {(["production", "purchase", "sale"] as const).map(kind => {
              const count = entries.filter(t => t.type === kind).length;
              return count ? <Text key={kind} style={styles.text}>{count} {kind.toUpperCase()} → {type === "keep" ? kind.toUpperCase() : type.toUpperCase()}</Text> : null;
            })}
            <Text style={styles.impact}>Net stock adjustment: {delta >= 0 ? "+" : ""}{fmtMT(delta)} MT</Text>
            <Text style={styles.text}>Production and Purchase add stock; Sale subtracts stock. Quantities, notes and products stay the same. All selected entries are saved together.</Text>
          </> : <>
            <View style={{ minHeight: 76 }}><DateField label="NEW DATE (OPTIONAL)" value={date} onChangeText={setDate} testID="bulk-edit-date" invalid={!!date && !fromDMY(date)} /></View>
            <Text style={styles.text}>Leave the date blank to keep each entry's date.</Text>
            <Segmented options={[{ key: "keep", label: "KEEP TYPE" }, { key: "production", label: "PRODUCTION" }, { key: "purchase", label: "PURCHASE" }, { key: "sale", label: "SALE" }]} value={type} onChange={setType} testPrefix="bulk-edit-type" />
            <Text style={styles.text}>Choose a date, a type, or both. A selected type applies to every selected entry.</Text>
          </>}
          {error && <Text style={styles.error} accessibilityRole="alert">{error}</Text>}
          <PrimaryButton label={review ? "CONFIRM CHANGES" : "REVIEW CHANGES"} onPress={review ? save : () => setReview(true)} loading={saving} disabled={!valid} testID="bulk-edit-save" />
          {review && !saving && <Pressable onPress={() => { setReview(false); setError(null); }} style={styles.button}><Text style={styles.buttonText}>BACK</Text></Pressable>}
          <Pressable disabled={saving} onPress={cancel} style={styles.button} testID="bulk-edit-cancel"><Text style={styles.buttonText}>CANCEL</Text></Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}

const useStyles = makeStyles(c => ({
  backdrop: { flex: 1, backgroundColor: c.scrim, justifyContent: "flex-end", alignItems: "center" },
  sheet: { maxHeight: "90%", width: "100%", maxWidth: 640, flexGrow: 0, backgroundColor: c.surface, borderTopWidth: 4, borderTopColor: c.brandPrimary },
  content: { padding: spacing.lg, gap: spacing.md },
  title: { color: c.onSurface, fontSize: font.xl, fontWeight: "900" },
  text: { color: c.onSurfaceTertiary, fontSize: font.base },
  impact: { color: c.onSurface, fontSize: font.lg, fontWeight: "800" },
  error: { color: c.error, fontSize: font.base },
  button: { minHeight: 44, alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: c.onSurface },
  buttonText: { color: c.onSurface, fontWeight: "800" },
}));
