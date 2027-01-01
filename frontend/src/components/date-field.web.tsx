import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";

import { fromDMY, toDMY } from "@/src/api";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";
import type { DateFieldProps } from "./date-field";

export function DateField({
  label,
  value,
  onChangeText,
  testID,
  placeholder = "DD-MM-YYYY",
  compact,
  invalid,
}: DateFieldProps) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);

  const iso = fromDMY(value) ?? "";

  return (
    <View style={[styles.field, compact && styles.compactField]}>
      <Text style={styles.label}>{label}</Text>

      <View
        style={[
          styles.row,
          compact && styles.compact,
          invalid && styles.invalid,
        ]}
      >
        <TextInput
          testID={testID}
          accessibilityLabel={`${label}, DD-MM-YYYY`}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={10}
          style={[styles.input, compact && styles.compactInput]}
        />

        <View style={[styles.calendar, focused && styles.focused]}>
          <MaterialDesignIcons
            name="calendar-month-outline"
            size={24}
            color={colors.brandPrimary}
            importantForAccessibility="no"
          />

          <input
            type="date"
            aria-label={`Choose ${label.toLowerCase()} date`}
            data-testid={`${testID}-calendar`}
            title="Choose a date"
            value={iso}
            onChange={(event) => {
              const selectedDate = event.currentTarget.value;

              if (selectedDate) {
                onChangeText(toDMY(selectedDate));
              }
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              height: "100%",
              opacity: 0,
              cursor: "pointer",
              zIndex: 2,
              margin: 0,
              padding: 0,
              border: 0,
            }}
          />
        </View>
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  field: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xs,
  },

  label: {
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 1,
    color: c.onSurfaceTertiary,
  },

  row: {
    height: 48,
    borderWidth: 2,
    borderColor: c.onSurface,
    backgroundColor: c.surface,
    flexDirection: "row",
    alignItems: "stretch",
  },

  invalid: {
    borderColor: c.error,
  },

  input: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: spacing.md,
    fontSize: font.lg,
    color: c.onSurface,
    fontFamily: mono,
  },

  compact: {
    height: 44,
  },

  compactField: {
    flexBasis: 160,
    minWidth: 160,
  },

  compactInput: {
    paddingHorizontal: spacing.sm,
    fontSize: font.base,
  },

  calendar: {
    width: 44,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
    borderLeftWidth: 1,
    borderLeftColor: c.borderStrong,
    position: "relative",
  },

  focused: {
    backgroundColor: c.brandTertiary,
    borderLeftColor: c.brandPrimary,
  },
}));
