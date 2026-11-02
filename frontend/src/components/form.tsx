import { Pressable, Text, TextInput, TextInputProps, View } from "react-native";

import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

export function Field({ label, big, ...props }: TextInputProps & { label: string; big?: boolean }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.muted}
        {...props}
        style={[styles.input, big && styles.big, props.style]}
      />
    </View>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  testPrefix,
}: {
  options: { key: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  testPrefix: string;
}) {
  const styles = useStyles();
  return (
    <View style={styles.seg}>
      {options.map((o) => {
        const active = o.key === value;
        return (
          <Pressable
            key={o.key}
            testID={`${testPrefix}-${o.key}`}
            onPress={() => onChange(o.key)}
            style={[styles.segBtn, active && styles.segActive]}
          >
            <Text style={[styles.segText, active && styles.segTextActive]} numberOfLines={1} adjustsFontSizeToFit>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function PrimaryButton({
  label,
  onPress,
  loading,
  disabled,
  testID,
}: {
  label: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  testID: string;
}) {
  const styles = useStyles();
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={loading || disabled}
      style={({ pressed }) => [styles.btn, (loading || disabled) && { opacity: 0.5 }, pressed && { opacity: 0.85 }]}
    >
      <Text style={styles.btnText}>{loading ? "SAVING…" : label}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles((c) => ({
  field: { gap: spacing.xs, flex: 1 },
  label: { fontSize: 11, fontWeight: "900", letterSpacing: 1, color: c.onSurfaceTertiary },
  input: {
    height: 48,
    borderWidth: 2,
    borderColor: c.onSurface,
    paddingHorizontal: spacing.md,
    fontSize: font.lg,
    color: c.onSurface,
    backgroundColor: c.surface,
    fontFamily: mono,
  },
  big: { height: 64, fontSize: 28, fontWeight: "800" },
  seg: { flexDirection: "row", borderWidth: 2, borderColor: c.onSurface },
  segBtn: { flex: 1, minHeight: 52, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xs },
  segActive: { backgroundColor: c.onSurface },
  segText: { fontWeight: "800", fontSize: font.sm, color: c.onSurface, letterSpacing: 0.5, textAlign: "center" },
  segTextActive: { color: c.surface },
  btn: { height: 56, backgroundColor: c.brandPrimary, alignItems: "center", justifyContent: "center" },
  btnText: { color: c.onBrandPrimary, fontWeight: "900", fontSize: font.lg, letterSpacing: 1 },
}));
