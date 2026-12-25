import { resetOnLeave } from "@/src/components/reset-on-leave";
import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, CATEGORY_LABELS, fmtMT, Summary, Category } from "@/src/api";
import { useAuth } from "@/src/auth";
import { usesNativeTabs } from "@/src/navigation";
import { Perm, permSummary, useCan } from "@/src/perms";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

function ProfileScreen() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const { user, signOut } = useAuth();
  const can = useCan();
  const router = useRouter();
  const isAdmin = user?.role === "admin";
  const summary = useQuery({ queryKey: ["summary"], queryFn: () => api<Summary>("/stock/summary"), enabled: can("view_stock") });
  const reqCount = useQuery({
    queryKey: ["admin-count"],
    queryFn: () => api<{ pending: number }>("/admin/requests/count"),
    enabled: isAdmin,
  });
  useFocusEffect(
    useCallback(() => {
      if (isAdmin) reqCount.refetch();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isAdmin]),
  );
  const pending = reqCount.data?.pending ?? 0;

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={{ paddingTop: insets.top + spacing.md, paddingBottom: bottomChrome + spacing.xl }}
      testID="profile-screen"
    >
      <Text style={styles.title}>PROFILE</Text>
      <View style={styles.userBox}>
        {user?.picture ? (
          <Image source={{ uri: user.picture }} style={styles.avatar} />
        ) : (
          <View style={[styles.avatar, styles.avatarFallback]}>
            <MaterialDesignIcons name="account" size={32} color={colors.onSurfaceInverse} />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text style={styles.name} testID="profile-name">{user?.name}</Text>
          <Text style={styles.email} testID="profile-email">{user?.auth === "phone" ? `+91 ${user.phone}` : user?.email}</Text>
          <Text style={styles.role} testID="profile-role">{isAdmin ? "OWNER · ALL PERMISSIONS" : permSummary((user?.perms ?? []) as Perm[])}</Text>
        </View>
      </View>

      {isAdmin && (
        <>
          <Text style={styles.section}>ACCESS</Text>
          <Pressable testID="access-requests-button" onPress={() => router.push("/people?tab=requests")} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceSecondary }]}>
            <MaterialDesignIcons name="account-clock-outline" size={22} color={colors.onSurface} />
            <Text style={[styles.rowLabel, { marginLeft: spacing.md }]}>Access requests</Text>
            {pending > 0 && (
              <View style={styles.badge} testID="access-requests-badge">
                <Text style={styles.badgeText}>{pending}</Text>
              </View>
            )}
            <MaterialDesignIcons name="chevron-right" size={22} color={colors.muted} />
          </Pressable>
          <Pressable testID="people-button" onPress={() => router.push("/people?tab=people")} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceSecondary }]}>
            <MaterialDesignIcons name="account-group-outline" size={22} color={colors.onSurface} />
            <Text style={[styles.rowLabel, { marginLeft: spacing.md }]}>People & permissions</Text>
            <MaterialDesignIcons name="chevron-right" size={22} color={colors.muted} />
          </Pressable>
        </>
      )}

      {can("view_stock") && <>
      <Text style={styles.section}>STOCK SUMMARY</Text>
      {(Object.keys(CATEGORY_LABELS) as Category[]).map((c) => (
        <View key={c} style={styles.row}>
          <Text style={styles.rowLabel}>{CATEGORY_LABELS[c]}</Text>
          <Text style={styles.rowCount}>{summary.data?.counts[c] ?? 0} items</Text>
          <Text style={styles.rowVal} testID={`profile-total-${c}`}>{summary.data ? fmtMT(summary.data.totals[c]) : "—"} MT</Text>
        </View>
      ))}
      <View style={[styles.row, styles.totalRow]}>
        <Text style={[styles.rowLabel, styles.totalText]}>TOTAL</Text>
        <Text style={[styles.rowVal, styles.totalText]}>{summary.data ? fmtMT(summary.data.grand_total) : "—"} MT</Text>
      </View>
      </>}

      {can("opening_import") && !can("view_stock") && (
        <Pressable accessibilityRole="button" onPress={() => router.push("/import-stock")} style={styles.outline}>
          <MaterialDesignIcons name="file-import-outline" size={20} color={colors.onSurface} />
          <Text style={styles.outlineText}>IMPORT OPENING STOCK</Text>
        </Pressable>
      )}

      {(user?.auth === "phone" || user?.auth === "email") && (
        <Pressable testID="change-password-button" onPress={() => router.push("/change-password")} style={({ pressed }) => [styles.outline, pressed && { opacity: 0.8 }]}>
          <MaterialDesignIcons name="lock-outline" size={20} color={colors.onSurface} />
          <Text style={styles.outlineText}>CHANGE PASSWORD</Text>
        </Pressable>
      )}

      <Pressable
        testID="logout-button"
        onPress={signOut}
        style={({ pressed }) => [styles.logout, pressed && { opacity: 0.8 }]}
      >
        <MaterialDesignIcons name="logout" size={20} color={colors.onError} />
        <Text style={styles.logoutText}>SIGN OUT</Text>
      </Pressable>
          <Text
        style={{
          textAlign: "center",
          color: colors.muted,
          fontSize: 11,
          marginTop: spacing.lg,
        }}
      >
        MILLSTOCK · DEPLOYMENT TEST
      </Text>
    </ScrollView>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  title: { fontSize: 32, fontWeight: "900", color: c.onSurface, letterSpacing: -1, paddingHorizontal: spacing.lg, marginBottom: spacing.md },
  userBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.lg,
    borderTopWidth: 2,
    borderBottomWidth: 2,
    borderColor: c.onSurface,
  },
  avatar: { width: 56, height: 56 },
  avatarFallback: { backgroundColor: c.surfaceInverse, alignItems: "center", justifyContent: "center" },
  name: { fontSize: font.xl, fontWeight: "800", color: c.onSurface },
  email: { fontSize: font.base, color: c.muted, marginTop: 2 },
  section: { fontSize: 11, fontWeight: "900", letterSpacing: 1.5, color: c.muted, paddingHorizontal: spacing.lg, paddingTop: spacing.xl, paddingBottom: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: c.border },
  rowLabel: { flex: 1, fontSize: font.base, fontWeight: "700", color: c.onSurface },
  rowCount: { fontSize: font.sm, color: c.muted, marginRight: spacing.md },
  rowVal: { fontSize: font.base, fontWeight: "800", color: c.onSurface, fontFamily: mono },
  totalRow: { backgroundColor: c.surfaceInverse, borderBottomWidth: 0 },
  totalText: { color: c.onSurfaceInverse },
  logout: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.xl,
    height: 52,
    backgroundColor: c.error,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
  },
  logoutText: { color: c.onError, fontWeight: "800", letterSpacing: 1 },
  role: { fontSize: 11, fontWeight: "800", color: c.brandPrimary, marginTop: 4, letterSpacing: 0.5 },
  badge: { minWidth: 24, height: 24, paddingHorizontal: 6, backgroundColor: c.error, alignItems: "center", justifyContent: "center", marginRight: spacing.sm },
  badgeText: { color: c.onError, fontWeight: "900", fontSize: font.sm },
  outline: { marginHorizontal: spacing.lg, marginTop: spacing.xl, height: 52, borderWidth: 2, borderColor: c.onSurface, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  outlineText: { color: c.onSurface, fontWeight: "800", letterSpacing: 1 },
}));

export default resetOnLeave(ProfileScreen);
