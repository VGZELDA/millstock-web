import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BulkEntryForm } from "@/src/components/bulk-entry-form";
import { ProductForm } from "@/src/components/add-product-form";
import { Segmented } from "@/src/components/form";
import { resetOnLeave } from "@/src/components/reset-on-leave";
import { useCan } from "@/src/perms";
import { font, makeStyles, spacing } from "@/src/theme";

function AddScreen() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const can = useCan();
  const entries = can("production") || can("purchase") || can("sale");
  const products = can("products_edit");
  const [selected, setSelected] = useState<"entries" | "product">("entries");
  const [revision, setRevision] = useState(0);
  const mode = entries && products ? selected : entries ? "entries" : products ? "product" : null;

  return (
    <View style={styles.root} testID="add-screen">
      <View style={[styles.header, { paddingTop: insets.top + spacing.md }]}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>ADD</Text>
          {can("opening_import") && <Pressable accessibilityRole="button" testID="add-import-button" onPress={() => router.push("/import-stock")} style={styles.importButton}>
            <Text style={styles.importText}>IMPORT</Text>
          </Pressable>}
        </View>
        {entries && products ? <Segmented
          testPrefix="add-mode"
          value={mode!}
          onChange={setSelected}
          options={[{ key: "entries", label: "ENTRIES" }, { key: "product", label: "ADD PRODUCT" }]}
        /> : mode && <Text style={styles.subtitle}>{mode === "entries" ? "ENTRIES" : "ADD PRODUCT"}</Text>}
      </View>
      {mode === "entries" && <BulkEntryForm key={`entries-${revision}`} embedded onSaved={() => setRevision((r) => r + 1)} />}
      {mode === "product" && <ProductForm key={`product-${revision}`} embedded onSaved={() => setRevision((r) => r + 1)} />}
      {!mode && <Text style={styles.message}>Use Import to add opening stock. Ask the owner for permission to add entries or products.</Text>}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, gap: spacing.md, borderBottomWidth: 2, borderBottomColor: c.onSurface },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: 32, fontWeight: "900", color: c.onSurface, letterSpacing: -1 },
  subtitle: { fontSize: font.base, fontWeight: "800", color: c.onSurface },
  importButton: { padding: spacing.sm, borderWidth: 2, borderColor: c.onSurface },
  importText: { fontWeight: "800", color: c.onSurface },
  message: { padding: spacing.lg, color: c.muted, fontSize: font.base },
}));

export default resetOnLeave(AddScreen);
