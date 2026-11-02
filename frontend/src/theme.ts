// Design tokens for this app. Light theme only (from /app/design_guidelines.json).
import { useMemo } from "react";
import { Appearance, Platform, StyleSheet, useColorScheme } from "react-native";
import type { ViewStyle, TextStyle, ImageStyle } from "react-native";

export type ColorScheme = "light" | "dark";

const light = {
  surface: "#ffffff",
  onSurface: "#000000",
  surfaceSecondary: "#f4f4f5",
  onSurfaceSecondary: "#18181b",
  surfaceTertiary: "#e4e4e7",
  onSurfaceTertiary: "#27272a",
  surfaceInverse: "#18181b",
  onSurfaceInverse: "#ffffff",
  muted: "#71717a",

  brand: "#ea580c",
  onBrand: "#ffffff",
  brandPrimary: "#c2410c",
  onBrandPrimary: "#ffffff",
  brandSecondary: "#9a3412",
  onBrandSecondary: "#ffffff",
  brandTertiary: "#ffedd5",
  onBrandTertiary: "#7c2d12",

  success: "#166534",
  onSuccess: "#ffffff",
  warning: "#854d0e",
  onWarning: "#ffffff",
  error: "#991b1b",
  onError: "#ffffff",
  info: "#3f3f46",
  onInfo: "#ffffff",

  border: "#e4e4e7",
  borderStrong: "#d4d4d8",
  divider: "#e4e4e7",
  scrim: "rgba(0,0,0,0.55)",
};

export type ThemeColors = typeof light;

export const defaultScheme = "light" satisfies ColorScheme;

export const themes: { light: ThemeColors; dark?: ThemeColors } = { light };

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 };
export const font = { sm: 12, base: 14, lg: 16, xl: 20, xxl: 24 };
export const mono = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

export function setColorScheme(scheme: ColorScheme | null) {
  Appearance.setColorScheme?.(scheme ?? "unspecified");
}

setColorScheme?.(themes.dark ? null : defaultScheme);

export function useTheme(): { scheme: ColorScheme; colors: ThemeColors } {
  const system = useColorScheme();
  const scheme: ColorScheme = (system === "light" || system === "dark") && themes[system] ? system : defaultScheme;
  return { scheme, colors: themes[scheme] ?? themes.light };
}

type NamedStyles<T> = { [P in keyof T]: ViewStyle | TextStyle | ImageStyle };
export function makeStyles<T extends NamedStyles<T> | NamedStyles<any>>(
  factory: (colors: ThemeColors) => T & NamedStyles<any>,
): () => T {
  return function useStyles(): T {
    const { colors } = useTheme();
    return useMemo(() => StyleSheet.create(factory(colors)), [colors]);
  };
}
