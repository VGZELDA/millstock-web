import { useEffect, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, ApiError, CATEGORY_LABELS, Category, fmtMT, toDMY } from "@/src/api";
import { PrimaryButton, Segmented } from "@/src/components/form";
import { font, makeStyles, spacing } from "@/src/theme";

type Decision = "keep" | "discard";
type Review = { token: string; changed: boolean; duplicates: {
  row_index: number; type: string; date: string; size_label: string; grade: string;
  category: Category; weight_mt: number; existing_count: number; previous_rows: number[];
}[] };

/** Every confirmation submits the original payload. A changed database gets a fresh review. */
export function useDuplicateEntry() {
  const [review, setReview] = useState<Review | null>(null);
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const resolve = useRef<((value: Record<string, Decision> | null) => void) | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; resolve.current?.(null); }; }, []);
  const styles = useStyles(), insets = useSafeAreaInsets();
  const finish = (value: Record<string, Decision> | null) => {
    const callback = resolve.current; resolve.current = null; setReview(null); callback?.(value);
  };
  async function save<T>(path: string, body: Record<string, unknown>): Promise<T | null> {
    let request = body;
    for (;;) {
      try { return await api<T>(path, { method: "POST", body: request }); }
      catch (error) {
        if (!(error instanceof ApiError) || error.status !== 409 || !error.data?.duplicate_review_required || !error.data?.review) throw error;
        if (!mounted.current) return null;
        const next = error.data.review as Review;
        const choices = await new Promise<Record<string, Decision> | null>(done => {
          resolve.current = done; setDecisions({}); setReview(next);
        });
        if (!choices) return null;
        request = { ...body, duplicate_review: { token: next.token, decisions: choices } };
      }
    }
  }
  const ready = !!review && review.duplicates.every(d => !!decisions[String(d.row_index)]);
  const sheet = review && (
    <Modal visible transparent animationType="fade" onRequestClose={() => finish(null)}>
      <View style={styles.backdrop}>
        <ScrollView style={styles.sheet} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.lg }]} testID="duplicate-review-sheet">
          <Text style={styles.title}>POSSIBLE DUPLICATE ENTRIES</Text>
          <Text style={styles.text}>{review.changed ? "Matching entries changed since your last review. Please review these warnings again." : "Nothing has been saved yet. Choose Keep or Discard for each entry below."}</Text>
          <Text style={styles.text}>Matches use date, entry type, size/grade/category and weight. Notes and the person entering the data do not affect the check.</Text>
          {review.duplicates.map(d => (
            <View key={d.row_index} style={styles.entry} testID={`duplicate-entry-${d.row_index}`}>
              <Text style={styles.entryTitle}>ENTRY {d.row_index + 1} · {d.type.replaceAll("_", " ").toUpperCase()} · {toDMY(d.date)}</Text>
              <Text style={styles.entryTitle}>{d.size_label} · {d.grade} · {fmtMT(d.weight_mt)} MT</Text>
              <Text style={styles.text}>{CATEGORY_LABELS[d.category]}</Text>
              {d.existing_count > 0 && <Text style={styles.warning}>Already saved: {d.existing_count} matching {d.existing_count === 1 ? "entry" : "entries"}.</Text>}
              {d.previous_rows.length > 0 && <Text style={styles.warning}>Also matches earlier entries in this submission: {d.previous_rows.map(n => n + 1).join(", ")}.</Text>}
              <Segmented<Decision> testPrefix={`duplicate-decision-${d.row_index}`} options={[{ key: "keep", label: "KEEP" }, { key: "discard", label: "DISCARD" }]}
                value={decisions[String(d.row_index)]} onChange={choice => setDecisions(previous => ({ ...previous, [String(d.row_index)]: choice }))} />
            </View>
          ))}
          <Text style={styles.text}>Keep saves another entry and adjusts stock again. Discard skips this new entry. Entries without warnings will be saved together with the ones you keep.</Text>
          <PrimaryButton label="CONFIRM CHOICES & SAVE" testID="duplicate-review-confirm" disabled={!ready} onPress={() => finish(decisions)} />
          <Pressable style={styles.cancel} testID="duplicate-review-cancel" onPress={() => finish(null)}><Text style={styles.cancelText}>BACK TO FORM</Text></Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
  return { save, sheet };
}

const useStyles = makeStyles(c => ({
  backdrop: { flex: 1, backgroundColor: c.scrim, justifyContent: "flex-end", alignItems: "center" },
  sheet: { width: "100%", maxWidth: 680, maxHeight: "90%", flexGrow: 0, backgroundColor: c.surface, borderTopWidth: 4, borderTopColor: c.warning },
  content: { padding: spacing.lg, gap: spacing.md },
  title: { color: c.onSurface, fontSize: font.xl, fontWeight: "900" },
  text: { color: c.onSurfaceTertiary, fontSize: font.base },
  entry: { gap: spacing.sm, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: c.border },
  entryTitle: { color: c.onSurface, fontSize: font.base, fontWeight: "800" },
  warning: { color: c.onSurface, fontSize: font.base },
  cancel: { minHeight: 48, justifyContent: "center", alignItems: "center", borderWidth: 1.5, borderColor: c.onSurface },
  cancelText: { color: c.onSurface, fontWeight: "800" },
}));
