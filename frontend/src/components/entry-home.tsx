import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useRouter } from "expo-router";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuth } from "@/src/auth";
import { usesNativeTabs } from "@/src/navigation";
import { useCan } from "@/src/perms";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

/** Home for people allowed to enter data but not to see stock balances. */
export function EntryHome() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const can = useCan();
  const { user } = useAuth();
  const actions = [
    can("production") && { key: "production", icon: "factory", label: "ADD PRODUCTION", href: "/bulk-entry?type=production" },
    can("purchase") && { key: "purchase", icon: "truck-delivery-outline", label: "ADD PURCHASE", href: "/bulk-entry?type=purchase" },
    can("sale") && { key: "sale", icon: "truck-fast-outline", label: "ADD SALE / DISPATCH", href: "/bulk-entry?type=sale" },
    can("products_edit") && { key: "product", icon: "plus-box-outline", label: "ADD PRODUCT", href: "/add-product" },
    can("opening_import") && { key: "import", icon: "file-upload-outline", label: "IMPORT OPENING STOCK", href: "/import-stock" },
  ].filter(Boolean) as { key: string; icon: any; label: string; href: any }[];

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={{ paddingTop: insets.top + spacing.md, paddingBottom: (usesNativeTabs ? insets.bottom : 0) + spacing.xl }}
      testID="entry-home-screen"
    >
      <Text style={styles.title}>ENTRY</Text>
      <Text style={styles.sub}>Hello {user?.name?.split(" ")[0]}. Pick what to enter. You can add one or multiple rows.</Text>
      <View style={styles.list}>
        {actions.map((a, i) => (
          <Pressable
            key={a.key}
            testID={`entry-home-${a.key}`}
            onPress={() => router.push(a.href)}
            style={({ pressed }) => [styles.btn, i === 0 && styles.btnPrimary, pressed && { opacity: 0.85 }]}
          >
            <MaterialDesignIcons name={a.icon} size={26} color={i === 0 ? colors.onBrandPrimary : colors.onSurface} />
            <Text style={[styles.btnText, i === 0 && { color: colors.onBrandPrimary }]}>{a.label}</Text>
            <MaterialDesignIcons name="chevron-right" size={24} color={i === 0 ? colors.onBrandPrimary : colors.muted} />
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  title: { fontSize: 32, fontWeight: "900", color: c.onSurface, letterSpacing: -1, paddingHorizontal: spacing.lg },
  sub: { fontSize: font.base, color: c.muted, paddingHorizontal: spacing.lg, marginTop: spacing.xs, marginBottom: spacing.lg },
  list: { paddingHorizontal: spacing.lg, gap: spacing.md },
  btn: { flexDirection: "row", alignItems: "center", gap: spacing.md, height: 72, paddingHorizontal: spacing.lg, borderWidth: 2, borderColor: c.onSurface },
  btnPrimary: { backgroundColor: c.brandPrimary, borderColor: c.brandPrimary },
  btnText: { flex: 1, fontSize: font.lg, fontWeight: "900", color: c.onSurface, letterSpacing: 0.5 },
}));
