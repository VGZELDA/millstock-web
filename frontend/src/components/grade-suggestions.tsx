import { Pressable, ScrollView, Text } from "react-native";

import { gradeKey } from "@/src/api";
import { makeStyles, mono, spacing, useTheme } from "@/src/theme";

/** Dropdown of existing grades matching what's typed. Parent decides when to show it (e.g. while focused). */
export function GradeSuggestions({
  query,
  grades,
  onPick,
  testID,
}: {
  query: string;
  grades: string[];
  onPick: (g: string) => void;
  testID: string;
}) {
  const styles = useStyles();
  const { colors } = useTheme();
  const key = gradeKey;
  const q = key(query);
  const list = grades
    .filter((g) => (q ? key(g).includes(q) && g !== query.trim().toUpperCase() : true))
    .sort((a, b) => Number(!key(a).startsWith(q)) - Number(!key(b).startsWith(q)))
    .slice(0, 6);
  if (!list.length) return null;
  return (
    <ScrollView style={styles.box} nestedScrollEnabled keyboardShouldPersistTaps="handled" testID={testID}>
      {list.map((g) => (
        <Pressable
          key={g}
          testID={`${testID}-option-${g}`}
          onPress={() => onPick(g)}
          style={({ pressed }) => [styles.option, pressed && { backgroundColor: colors.surfaceTertiary }]}
        >
          <Text style={styles.text}>{g}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const useStyles = makeStyles((c) => ({
  box: { maxHeight: 122, width: "62%", borderWidth: 1.5, borderColor: c.onSurface, backgroundColor: c.surfaceSecondary },
  option: { minHeight: 40, justifyContent: "center", paddingHorizontal: spacing.sm, borderBottomWidth: 1, borderBottomColor: c.border },
  text: { fontSize: 13, fontWeight: "800", color: c.onSurface, fontFamily: mono },
}));
