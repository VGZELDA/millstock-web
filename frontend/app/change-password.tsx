import { resetOnLeave } from "@/src/components/reset-on-leave";
import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { PasswordField } from "@/src/components/auth-fields";
import { PrimaryButton } from "@/src/components/form";
import { useToast } from "@/src/components/toast";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

function ChangePassword() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const toast = useToast();
  const { user, refreshUser, signOut } = useAuth();
  const forced = !!user?.must_change_password;
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setError(null);
    if (!cur) return setError(forced ? "Enter the temporary password." : "Enter your current password.");
    if (pw.length < 8) return setError("New password must be at least 8 characters.");
    if (pw !== pw2) return setError("New passwords don't match.");
    setSaving(true);
    try {
      await api("/auth/change-password", { method: "POST", body: { current_password: cur, new_password: pw } });
      toast("Password changed");
      await refreshUser();
      if (forced) router.replace("/");
      else if (router.canGoBack()) router.back();
      else router.replace("/");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.root} testID="change-password-screen">
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        {forced ? (
          <Pressable testID="change-password-signout" onPress={signOut} style={styles.iconBtn} hitSlop={8}>
            <MaterialDesignIcons name="logout" size={24} color={colors.onSurface} />
          </Pressable>
        ) : (
          <Pressable testID="change-password-close" onPress={() => router.back()} style={styles.iconBtn} hitSlop={8}>
            <MaterialDesignIcons name="close" size={26} color={colors.onSurface} />
          </Pressable>
        )}
        <Text style={styles.title}>{forced ? "SET NEW PASSWORD" : "CHANGE PASSWORD"}</Text>
      </View>
      <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.form, { paddingBottom: insets.bottom + spacing.xl }]}>
        {forced && <Text style={styles.note}>The owner reset your password. Choose a new one to continue.</Text>}
        <PasswordField label={forced ? "TEMPORARY PASSWORD" : "CURRENT PASSWORD"} value={cur} onChangeText={setCur} testID="cp-current-input" />
        <PasswordField label="NEW PASSWORD (MIN 8)" value={pw} onChangeText={setPw} testID="cp-new-input" />
        <PasswordField label="TYPE NEW PASSWORD AGAIN" value={pw2} onChangeText={setPw2} onSubmitEditing={submit} testID="cp-new2-input" />
        {error && <Text style={styles.error} testID="cp-error">{error}</Text>}
        <PrimaryButton testID="cp-submit-button" label="SAVE PASSWORD" onPress={submit} loading={saving} />
      </KeyboardAwareScrollView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.sm, paddingBottom: spacing.sm, borderBottomWidth: 2, borderBottomColor: c.onSurface },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { fontSize: font.xl, fontWeight: "900", color: c.onSurface },
  form: { padding: spacing.lg, gap: spacing.lg },
  note: { backgroundColor: c.brandTertiary, color: c.onBrandTertiary, padding: spacing.md, fontWeight: "700" },
  error: { backgroundColor: c.error, color: c.onError, padding: spacing.md, fontWeight: "700" },
}));

export default resetOnLeave(ChangePassword);
