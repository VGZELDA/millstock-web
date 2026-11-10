import { resetOnLeave } from "@/src/components/reset-on-leave";
import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { Link } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuth } from "@/src/auth";
import { PasswordField, PhoneField } from "@/src/components/auth-fields";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

const BG =
  "https://images.unsplash.com/photo-1496247749665-49cf5b1022e9?crop=entropy&cs=srgb&fm=jpg&q=85&w=1200";

function Login() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { signInEmail, signInPhone, error } = useAuth();
  const [phone, setPhone] = useState("");
  const [owner, setOwner] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const submit = async () => {
    setMsg(null);
    if (owner && !email.includes("@")) return setMsg("Enter your owner email address.");
    if (!owner && phone.length !== 10) return setMsg("Enter your 10-digit mobile number.");
    if (!password) return setMsg("Enter your password.");
    setBusy(true);
    try {
      if (owner) await signInEmail(email, password);
      else await signInPhone(phone, password);
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  const shown = msg ?? error;

  return (
    <View style={styles.root} testID="login-screen">
      <Image source={{ uri: BG }} style={styles.bg} contentFit="cover" />
      <LinearGradient colors={["transparent", colors.scrim, colors.surfaceInverse]} style={styles.bg} />
      <KeyboardAwareScrollView
        bottomOffset={24}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.xl, paddingBottom: insets.bottom + spacing.xl }]}
      >
        <Animated.View entering={FadeInDown.duration(500)}>
          <View style={styles.tag}>
            <Text style={styles.tagText}>ROLLING MILL / FLAT PRODUCTS</Text>
          </View>
        </Animated.View>
        <View style={{ flex: 1, minHeight: spacing.xxl }} />
        <Animated.View entering={FadeInDown.delay(150).duration(500)}>
          <Text style={styles.title}>MILL{"\n"}STOCK</Text>
          <Text style={styles.sub}>Track plates, sheets & coils by size and grade.</Text>
        </Animated.View>
        {shown ? (
          <Text style={styles.error} testID="login-error">
            {shown}
          </Text>
        ) : null}
        <Animated.View entering={FadeInDown.delay(300).duration(500)} style={{ gap: spacing.md }}>
          <View style={{ flexDirection: "row", gap: spacing.md }}>
            {[false, true].map(isOwner => <Pressable key={String(isOwner)} onPress={() => { setOwner(isOwner); setMsg(null); }} accessibilityRole="tab" accessibilityState={{ selected: owner === isOwner }} style={[styles.link, { borderBottomWidth: owner === isOwner ? 2 : 0, borderBottomColor: colors.brand }]}><Text style={styles.linkText}>{isOwner ? "OWNER" : "STAFF"}</Text></Pressable>)}
          </View>
          {owner ? <View style={{ gap: spacing.xs }}><Text style={styles.linkText}>OWNER EMAIL</Text><TextInput testID="login-email-input" accessibilityLabel="Owner email" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" placeholder="you@example.com" placeholderTextColor={colors.muted} style={{ height: 52, paddingHorizontal: spacing.md, backgroundColor: colors.surface, color: colors.onSurface, fontSize: font.lg }} /></View> : <PhoneField label="MOBILE NUMBER" labelColor={colors.onSurfaceInverse} value={phone} onChangeText={setPhone} testID="login-phone-input" />}
          <PasswordField
            label="PASSWORD"
            labelColor={colors.onSurfaceInverse}
            value={password}
            onChangeText={setPassword}
            onSubmitEditing={submit}
            placeholder="Your password"
            testID="login-password-input"
          />
          <Pressable
            testID="phone-signin-button"
            onPress={submit}
            disabled={busy}
            style={({ pressed }) => [styles.btn, pressed && { opacity: 0.85 }]}
          >
            {busy ? (
              <ActivityIndicator color={colors.onBrandPrimary} />
            ) : (
              <>
                <MaterialDesignIcons name={owner ? "email-outline" : "cellphone"} size={22} color={colors.onBrandPrimary} />
                <Text style={styles.btnText}>{owner ? "SIGN IN AS OWNER" : "SIGN IN WITH PHONE"}</Text>
              </>
            )}
          </Pressable>
          <Link href="/request-access" asChild>
            <Pressable testID="request-access-link" hitSlop={8} style={styles.link}>
              <Text style={styles.linkText}>New here? REQUEST ACCESS →</Text>
            </Pressable>
          </Link>
          {owner && <Text style={styles.linkText}>Forgot your password? Contact the person who manages your Supabase project to reset it.</Text>}
        </Animated.View>
      </KeyboardAwareScrollView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surfaceInverse },
  bg: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  content: { flexGrow: 1, width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: spacing.xl },
  tag: { alignSelf: "flex-start", backgroundColor: c.brand, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  tagText: { color: c.onBrand, fontSize: font.sm, fontWeight: "800", letterSpacing: 1.5 },
  title: { color: c.onSurfaceInverse, fontSize: 56, lineHeight: 56, fontWeight: "900", letterSpacing: -2 },
  sub: { color: c.onSurfaceInverse, opacity: 0.8, fontSize: font.base, lineHeight: 21, marginTop: spacing.sm, marginBottom: spacing.lg },
  error: { color: c.onError, backgroundColor: c.error, padding: spacing.md, marginBottom: spacing.md, fontSize: font.base },
  btn: { height: 56, backgroundColor: c.brandPrimary, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.md },
  btnOutline: { backgroundColor: "transparent", borderWidth: 2, borderColor: c.onSurfaceInverse },
  btnText: { color: c.onBrandPrimary, fontSize: font.lg, fontWeight: "800", letterSpacing: 1 },
  link: { alignSelf: "center", paddingVertical: spacing.sm, minHeight: 44, justifyContent: "center" },
  linkText: { color: c.brand, fontWeight: "900", fontSize: font.base, letterSpacing: 0.5 },
  orRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  orLine: { flex: 1, height: 1, backgroundColor: c.muted },
  orText: { color: c.muted, fontSize: 11, fontWeight: "900", letterSpacing: 1 },
}));

export default resetOnLeave(Login);
