import { resetOnLeave } from "@/src/components/reset-on-leave";
import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, toDMY } from "@/src/api";
import { ConfirmSheet } from "@/src/components/confirm-sheet";
import { PrimaryButton } from "@/src/components/form";
import { useToast } from "@/src/components/toast";
import { Perm, PERM_DEPS, PERM_GROUPS, PERM_LABEL, StaffUser, togglePerm } from "@/src/perms";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

function Person() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/people"));
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin-user", id], queryFn: () => api<StaffUser>(`/admin/users/${id}`) });
  const [perms, setPerms] = useState<Perm[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"remove" | "reset" | null>(null);
  const [tempPw, setTempPw] = useState<string | null>(null);
  const [autoNote, setAutoNote] = useState<string | null>(null);

  const u = q.data;
  if (!u) {
    return (
      <View style={[styles.root, styles.center]}>
        {q.isError ? <Text style={styles.muted}>{(q.error as Error).message}</Text> : <ActivityIndicator color={colors.brand} size="large" />}
      </View>
    );
  }
  const pending = u.status === "pending";
  const cur = perms ?? (pending ? [] : u.perms);
  const changed = perms !== null && [...perms].sort().join() !== [...u.perms].sort().join();

  const toggle = (p: Perm) => {
    const next = togglePerm(cur, p);
    const dep = PERM_DEPS[p];
    setAutoNote(!cur.includes(p) && dep && !cur.includes(dep) ? `${PERM_LABEL[p]} needs ${PERM_LABEL[dep]} — ticked it too.` : null);
    setPerms(next);
  };

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      qc.invalidateQueries({ queryKey: ["admin-count"] });
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(null);
    }
  };

  const approve = () =>
    run("approve", async () => {
      await api(`/admin/users/${id}/approve`, { method: "POST", body: { perms: cur } });
      toast(`${u.name} approved`);
      goBack();
    });
  const reject = () =>
    run("reject", async () => {
      await api(`/admin/users/${id}/reject`, { method: "POST" });
      toast(`${u.name}'s request rejected`);
      goBack();
    });
  const save = () =>
    run("save", async () => {
      await api(`/admin/users/${id}/perms`, { method: "PUT", body: { perms: cur } });
      await q.refetch();
      setPerms(null);
      toast("Permissions saved");
    });
  const remove = () =>
    run("remove", async () => {
      setConfirm(null);
      await api(`/admin/users/${id}/remove`, { method: "POST" });
      toast(`${u.name}'s access removed`);
      goBack();
    });
  const reset = () =>
    run("reset", async () => {
      setConfirm(null);
      const r = await api<{ temp_password: string }>(`/admin/users/${id}/reset-password`, { method: "POST" });
      setTempPw(r.temp_password);
    });

  return (
    <View style={styles.root} testID="person-screen">
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable testID="person-back-button" onPress={goBack} style={styles.iconBtn} hitSlop={8}>
          <MaterialDesignIcons name="arrow-left" size={26} color={colors.onSurface} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title} numberOfLines={1}>{u.name}</Text>
          <Text style={styles.phone}>+91 {u.phone} · {pending ? `requested ${toDMY(u.created_at?.slice(0, 10))}` : "has access"}</Text>
        </View>
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: spacing.xl }}>
        <Text style={styles.intro}>
          {pending ? "Tick what this person may use, then approve." : "Changes apply on their next action or screen refresh."}
        </Text>
        {autoNote && <Text style={styles.autoNote} testID="perm-auto-note">{autoNote}</Text>}
        {PERM_GROUPS.map((g) => (
          <View key={g.title}>
            <Text style={styles.group}>{g.title}</Text>
            {g.perms.map((p) => {
              const on = cur.includes(p.key);
              return (
                <Pressable
                  key={p.key}
                  testID={`perm-${p.key}`}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  onPress={() => toggle(p.key)}
                  style={({ pressed }) => [styles.permRow, on && { backgroundColor: colors.brandTertiary }, pressed && { opacity: 0.8 }]}
                >
                  <MaterialDesignIcons name={on ? "checkbox-marked" : "checkbox-blank-outline"} size={28} color={on ? colors.brandPrimary : colors.muted} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.permLabel}>{p.label}</Text>
                    <Text style={styles.permDesc}>{p.desc}</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ))}

        {tempPw && (
          <View style={styles.tempBox} testID="temp-password-box">
            <Text style={styles.tempLabel}>TEMPORARY PASSWORD — TELL {u.name.toUpperCase()} IN PERSON</Text>
            <Text style={styles.tempVal} selectable testID="temp-password-value">{tempPw}</Text>
            <Text style={styles.permDesc}>They&apos;ll be asked to choose a new password after signing in.</Text>
          </View>
        )}

        {!pending && (
          <View style={styles.dangerZone}>
            <Pressable testID="person-reset-button" onPress={() => setConfirm("reset")} style={({ pressed }) => [styles.outlineBtn, pressed && { opacity: 0.8 }]}>
              <MaterialDesignIcons name="lock-reset" size={20} color={colors.onSurface} />
              <Text style={styles.outlineText}>{busy === "reset" ? "RESETTING…" : "RESET PASSWORD"}</Text>
            </Pressable>
            <Pressable testID="person-remove-button" onPress={() => setConfirm("remove")} style={({ pressed }) => [styles.outlineBtn, { borderColor: colors.error }, pressed && { opacity: 0.8 }]}>
              <MaterialDesignIcons name="account-remove-outline" size={20} color={colors.error} />
              <Text style={[styles.outlineText, { color: colors.error }]}>REMOVE ACCESS</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.md }]}>
        {pending ? (
          <View style={styles.footerRow}>
            <Pressable testID="person-reject-button" disabled={!!busy} onPress={reject} style={({ pressed }) => [styles.rejectBtn, pressed && { opacity: 0.8 }]}>
              <Text style={styles.rejectText}>{busy === "reject" ? "…" : "REJECT"}</Text>
            </Pressable>
            <View style={{ flex: 2 }}>
              <PrimaryButton testID="person-approve-button" label={`APPROVE · ${cur.length} TICKED`} onPress={approve} loading={busy === "approve"} disabled={!cur.length} />
            </View>
          </View>
        ) : (
          <PrimaryButton testID="person-save-button" label="SAVE PERMISSIONS" onPress={save} loading={busy === "save"} disabled={!changed || !cur.length} />
        )}
      </View>

      <ConfirmSheet
        visible={confirm === "remove"}
        title="REMOVE ACCESS?"
        message={`${u.name} will be signed out at once and can no longer use the app.`}
        onCancel={() => setConfirm(null)}
        onConfirm={remove}
        testPrefix="person-remove"
      />
      <ConfirmSheet
        visible={confirm === "reset"}
        title="RESET PASSWORD?"
        message={`${u.name} will be signed out and get a temporary password to change after signing in.`}
        onCancel={() => setConfirm(null)}
        onConfirm={reset}
        testPrefix="person-reset"
      />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  center: { alignItems: "center", justifyContent: "center" },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.sm, paddingBottom: spacing.sm, borderBottomWidth: 2, borderBottomColor: c.onSurface },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { fontSize: font.xl, fontWeight: "900", color: c.onSurface },
  phone: { fontSize: font.sm, fontFamily: mono, color: c.muted },
  muted: { color: c.muted, fontSize: font.base },
  intro: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, color: c.onSurfaceTertiary, fontSize: font.base },
  autoNote: { marginHorizontal: spacing.lg, marginTop: spacing.sm, backgroundColor: c.surfaceInverse, color: c.onSurfaceInverse, padding: spacing.sm, fontSize: font.sm, fontWeight: "700" },
  group: { fontSize: 11, fontWeight: "900", letterSpacing: 1.5, color: c.muted, paddingHorizontal: spacing.lg, paddingTop: spacing.lg, paddingBottom: spacing.sm },
  permRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, minHeight: 64, borderBottomWidth: 1, borderBottomColor: c.border },
  permLabel: { fontSize: font.lg, fontWeight: "800", color: c.onSurface },
  permDesc: { fontSize: font.sm, color: c.muted, marginTop: 2 },
  tempBox: { margin: spacing.lg, borderWidth: 2, borderColor: c.brandPrimary, backgroundColor: c.brandTertiary, padding: spacing.md, gap: spacing.xs },
  tempLabel: { fontSize: 11, fontWeight: "900", letterSpacing: 1, color: c.onBrandTertiary },
  tempVal: { fontSize: 32, fontWeight: "900", fontFamily: mono, color: c.onSurface, letterSpacing: 4 },
  dangerZone: { padding: spacing.lg, gap: spacing.sm },
  outlineBtn: { height: 52, borderWidth: 2, borderColor: c.onSurface, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  outlineText: { fontWeight: "900", color: c.onSurface, letterSpacing: 1 },
  footer: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, backgroundColor: c.surface, borderTopWidth: 2, borderTopColor: c.onSurface },
  footerRow: { flexDirection: "row", gap: spacing.sm },
  rejectBtn: { flex: 1, height: 56, borderWidth: 2, borderColor: c.error, alignItems: "center", justifyContent: "center" },
  rejectText: { color: c.error, fontWeight: "900", fontSize: font.lg, letterSpacing: 1 },
}));

export default resetOnLeave(Person);
