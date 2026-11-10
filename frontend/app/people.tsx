import { resetOnLeave } from "@/src/components/reset-on-leave";
import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, toDMY } from "@/src/api";
import { Segmented } from "@/src/components/form";
import { permSummary, StaffUser } from "@/src/perms";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

function People() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<"requests" | "people">(params.tab === "people" ? "people" : "requests");
  const q = useQuery({ queryKey: ["admin-users"], queryFn: () => api<StaffUser[]>("/admin/users") });
  const pending = (q.data ?? []).filter((u) => u.status === "pending");
  const active = (q.data ?? []).filter((u) => u.status === "approved");
  const list = tab === "requests" ? pending : active;

  return (
    <View style={styles.root} testID="people-screen">
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable testID="people-back-button" onPress={() => (router.canGoBack() ? router.back() : router.replace("/profile"))} style={styles.iconBtn} hitSlop={8}>
          <MaterialDesignIcons name="arrow-left" size={26} color={colors.onSurface} />
        </Pressable>
        <Text style={styles.title}>ACCESS</Text>
      </View>
      <View style={{ padding: spacing.lg, paddingBottom: spacing.sm }}>
        <Segmented
          testPrefix="people-tab"
          value={tab}
          onChange={setTab}
          options={[
            { key: "requests", label: `REQUESTS (${pending.length})` },
            { key: "people", label: `PEOPLE (${active.length})` },
          ]}
        />
      </View>
      {q.isLoading ? (
        <ActivityIndicator color={colors.brand} size="large" style={{ marginTop: spacing.xxl }} />
      ) : (
        <FlatList
          data={list}
          keyExtractor={(u) => u.user_id}
          refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { q.refetch(); }} tintColor={colors.brand} />}
          contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xl }}
          ListEmptyComponent={
            <View style={styles.empty} testID="people-empty">
              <MaterialDesignIcons name={tab === "requests" ? "account-clock-outline" : "account-group-outline"} size={56} color={colors.borderStrong} />
              <Text style={styles.emptyText}>
                {tab === "requests" ? "No pending requests. New people tap \"Request access\" on the sign-in screen." : "Nobody has access yet."}
              </Text>
            </View>
          }
          renderItem={({ item: u }) => (
            <Pressable
              testID={`person-row-${u.phone}`}
              onPress={() => router.push(`/person/${u.user_id}`)}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceSecondary }]}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.name}>{u.name}</Text>
                <Text style={styles.phone}>+91 {u.phone}</Text>
                <Text style={styles.meta} numberOfLines={2}>
                  {u.status === "pending" ? `Requested ${toDMY(u.created_at?.slice(0, 10))}` : permSummary(u.perms)}
                </Text>
              </View>
              {u.status === "pending" && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>REVIEW</Text>
                </View>
              )}
              <MaterialDesignIcons name="chevron-right" size={22} color={colors.muted} />
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.sm, paddingBottom: spacing.sm, borderBottomWidth: 2, borderBottomColor: c.onSurface },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { fontSize: font.xl, fontWeight: "900", color: c.onSurface },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: c.border, minHeight: 72 },
  name: { fontSize: font.lg, fontWeight: "800", color: c.onSurface },
  phone: { fontSize: font.base, fontFamily: mono, color: c.onSurfaceTertiary },
  meta: { fontSize: font.sm, color: c.brandPrimary, fontWeight: "700" },
  badge: { backgroundColor: c.brandPrimary, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  badgeText: { color: c.onBrandPrimary, fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  empty: { alignItems: "center", padding: spacing.xxl, gap: spacing.md },
  emptyText: { color: c.muted, fontSize: font.base, textAlign: "center" },
}));

export default resetOnLeave(People);
