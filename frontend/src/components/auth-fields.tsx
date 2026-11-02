import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useState } from "react";
import { Pressable, Text, TextInput, TextInputProps, View } from "react-native";

import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

type P = Omit<TextInputProps, "style"> & { label: string; labelColor?: string };

export function PhoneField({ label, labelColor, ...props }: P) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, labelColor ? { color: labelColor } : null]}>{label}</Text>
      <View style={styles.box}>
        <Text style={styles.prefix}>+91</Text>
        <TextInput
          placeholder="98765 43210"
          placeholderTextColor={colors.muted}
          keyboardType="number-pad"
          maxLength={10}
          autoComplete="tel"
          textContentType="telephoneNumber"
          {...props}
          onChangeText={(v) => props.onChangeText?.(v.replace(/\D/g, ""))}
          style={styles.input}
        />
      </View>
    </View>
  );
}

export function PasswordField({ label, labelColor, ...props }: P) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [show, setShow] = useState(false);
  return (
    <View style={styles.field}>
      <Text style={[styles.label, labelColor ? { color: labelColor } : null]}>{label}</Text>
      <View style={styles.box}>
        <TextInput
          placeholderTextColor={colors.muted}
          secureTextEntry={!show}
          autoCapitalize="none"
          autoCorrect={false}
          {...props}
          style={styles.input}
        />
        <Pressable
          testID={props.testID ? `${props.testID}-toggle` : undefined}
          onPress={() => setShow((s) => !s)}
          hitSlop={8}
          style={styles.eye}
          accessibilityLabel={show ? "Hide password" : "Show password"}
        >
          <MaterialDesignIcons name={show ? "eye-off-outline" : "eye-outline"} size={22} color={colors.muted} />
        </Pressable>
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  field: { gap: spacing.xs },
  label: { fontSize: 11, fontWeight: "900", letterSpacing: 1, color: c.onSurfaceTertiary },
  box: { flexDirection: "row", alignItems: "center", height: 52, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface },
  prefix: { paddingHorizontal: spacing.md, fontSize: font.lg, fontWeight: "800", fontFamily: mono, color: c.onSurface, borderRightWidth: 2, borderRightColor: c.onSurface, height: "100%", textAlignVertical: "center", lineHeight: 48 },
  input: { flex: 1, minWidth: 0, height: "100%", paddingHorizontal: spacing.md, fontSize: font.lg, color: c.onSurface, fontFamily: mono },
  eye: { width: 48, height: "100%", alignItems: "center", justifyContent: "center" },
}));
