import { resetOnLeave } from "@/src/components/reset-on-leave";
import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { PasswordField, PhoneField } from "@/src/components/auth-fields";
import { Field, PrimaryButton } from "@/src/components/form";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

function RequestAccess() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const goBack = () => (router.canGoBack() ? router.back() : router.replace("/login"));
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async () => {
    setError(null);
    if (!name.trim()) return setError("Enter your name.");
    if (!/^[6-9]\d{9}$/.test(phone)) return setError("Enter a valid 10-digit mobile number.");
    if (pw.length < 8) return setError("Password must be at least 8 characters.");
    if (pw !== pw2) return setError("Passwords don't match.");
    setSaving(true);
    try {
      await api("/auth/signup", { method: "POST", body: { name: name.trim(), phone, password: pw } });
      setSent(true);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.root} testID="request-access-screen">
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable testID="request-back-button" onPress={goBack} style={styles.iconBtn} hitSlop={8}>
          <MaterialDesignIcons name="arrow-left" size={26} color={colors.onSurface} />
        </Pressable>
        <Text style={styles.title}>REQUEST ACCESS</Text>
      </View>
      {sent ? (
        <View style={styles.done} testID="request-sent">
          <MaterialDesignIcons name="clock-check-outline" size={64} color={colors.brandPrimary} />
          <Text style={styles.doneTitle}>Request sent – waiting for approval</Text>
          <Text style={styles.muted}>
            The owner will review your request and choose what you can use. Then sign in with +91 {phone} and your password.
          </Text>
          <View style={{ alignSelf: "stretch" }}>
            <PrimaryButton testID="request-done-button" label="BACK TO SIGN IN" onPress={() => (router.canGoBack() ? router.back() : router.replace("/login"))} />
          </View>
        </View>
      ) : (
        <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.form, { paddingBottom: insets.bottom + spacing.xl }]}>
          <Text style={styles.muted}>No SMS is sent — your mobile number is your username. The owner approves each person.</Text>
          <View style={{ flexDirection: "row" }}>
            <Field label="YOUR NAME" value={name} onChangeText={setName} placeholder="e.g. Ramesh Kumar" autoCapitalize="words" testID="request-name-input" style={{ fontFamily: undefined }} />
          </View>
          <PhoneField label="MOBILE NUMBER" value={phone} onChangeText={setPhone} testID="request-phone-input" />
          <PasswordField label="PASSWORD (MIN 8 CHARACTERS)" value={pw} onChangeText={setPw} testID="request-password-input" />
          <PasswordField label="TYPE PASSWORD AGAIN" value={pw2} onChangeText={setPw2} onSubmitEditing={submit} testID="request-password2-input" />
          {error && <Text style={styles.error} testID="request-error">{error}</Text>}
          <PrimaryButton testID="request-submit-button" label="SEND REQUEST" onPress={submit} loading={saving} />
        </KeyboardAwareScrollView>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.sm, paddingBottom: spacing.sm, borderBottomWidth: 2, borderBottomColor: c.onSurface },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { fontSize: font.xl, fontWeight: "900", color: c.onSurface },
  form: { padding: spacing.lg, gap: spacing.lg },
  muted: { color: c.muted, fontSize: font.base, lineHeight: 20, textAlign: "left" },
  error: { backgroundColor: c.error, color: c.onError, padding: spacing.md, fontWeight: "700" },
  done: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.xl, gap: spacing.lg },
  doneTitle: { fontSize: font.xl, fontWeight: "900", color: c.onSurface, textAlign: "center" },
}));

export default resetOnLeave(RequestAccess);
