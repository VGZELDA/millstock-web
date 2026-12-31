
import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Redirect, useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  api,
  Category,
  CATEGORY_LABELS,
  fmtMT,
  fromDMY,
  gradeKey,
  MergeStockRequest,
  MergeStockResult,
  sizeLabel,
  StockItem,
  Summary,
} from "@/src/api";

import { usesNativeTabs } from "@/src/navigation";
import { useToast } from "@/src/components/toast";
import { homeRoute } from "@/src/home";
import { MergeStockSheet } from "@/src/components/merge-stock-sheet";
import { DateField } from "@/src/components/date-field";
import { useCan } from "@/src/perms";
import { useAuth } from "@/src/auth";
import { exportStockExcel } from "@/src/utils/stock-excel";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

const CATS = Object.keys(CATEGORY_LABELS) as Category[];

function StockTab() {
  const can = useCan();
  const { user } = useAuth();

  return can("view_stock") ? (
    <StockScreen />
  ) : (
    <Redirect href={homeRoute(user)} />
  );
}

function StockScreen() {
  const styles = useStyles();
  const { colors } = useTheme();
  const can = useCan();
  const { signOut } = useAuth();

  const canMerge = can("products_edit") && can("products_delete");
  const canSelect = can("transfer") || canMerge;

  const insets = useSafeAreaInsets();
  const router = useRouter();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;

  const [category, setCategory] = useState<Category>("main");
  const [grade, setGrade] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [showZeroStock, setShowZeroStock] = useState(false);

  // Excel export
  const [exporting, setExporting] = useState(false);
  const [showExportDate, setShowExportDate] = useState(false);

  // Empty array means ALL grades.
  const [exportGrades, setExportGrades] = useState<string[]>([]);

  const [exportDate, setExportDate] = useState(() => {
    const d = new Date();

    return `${String(d.getDate()).padStart(2, "0")}-${String(
      d.getMonth() + 1
    ).padStart(2, "0")}-${d.getFullYear()}`;
  });

  const [signingOut, setSigningOut] = useState(false);

  const toast = useToast();

  const signOutFromHeader = async () => {
    setSigningOut(true);

    try {
      await signOut();
    } catch (e: any) {
      toast(e.message ?? "Could not sign out. Please try again.", "error");
    } finally {
      setSigningOut(false);
    }
  };

  // Open opening-stock-date dialog.
  const exportExcel = () => {
    const d = new Date();

    setExportDate(
      `${String(d.getDate()).padStart(2, "0")}-${String(
        d.getMonth() + 1
      ).padStart(2, "0")}-${d.getFullYear()}`
    );

    // Start each export with all grades selected.
    setExportGrades([]);
    setShowExportDate(true);
  };

  const toggleExportGrade = (selectedGrade: string) => {
    setExportGrades((current) => {
      const exists = current.some(
        (item) => gradeKey(item) === gradeKey(selectedGrade)
      );

      if (exists) {
        return current.filter(
          (item) => gradeKey(item) !== gradeKey(selectedGrade)
        );
      }

      return [...current, selectedGrade];
    });
  };

  // Opening date entered -> export previous day's closing stock.
  const confirmExportExcel = async () => {
    const isoDate = fromDMY(exportDate);

    if (!isoDate) {
      toast("Enter a valid date in DD-MM-YYYY format.", "error");
      return;
    }

    const [year, month, day] = isoDate.split("-").map(Number);

    const openingDate = new Date(
      Date.UTC(year, month - 1, day)
    );

    // Previous calendar day.
    openingDate.setUTCDate(openingDate.getUTCDate() - 1);

    const closingDate =
      `${openingDate.getUTCFullYear()}-` +
      `${String(openingDate.getUTCMonth() + 1).padStart(2, "0")}-` +
      `${String(openingDate.getUTCDate()).padStart(2, "0")}`;

    setExporting(true);

    try {
      // Pass closing date, opening heading date and selected grades.
      // An empty grade array means all grades.
      await exportStockExcel(closingDate, isoDate, exportGrades);
      setShowExportDate(false);
    } catch (e: any) {
      toast(e?.message ?? "Could not create Excel", "error");
    } finally {
      setExporting(false);
    }
  };

  const summary = useQuery({
    queryKey: ["summary"],
    queryFn: () => api<Summary>("/stock/summary"),
  });

  const grades = useQuery({
    queryKey: ["grades"],
    queryFn: () => api<string[]>("/grades"),
  });

  const gradeSearch = gradeKey(q);

  const gradeRank = (g: string) => {
    const key = gradeKey(g);

    return key === gradeSearch
      ? 0
      : key.startsWith(gradeSearch)
      ? 1
      : 2;
  };

  const suggestedGrades = (grades.data ?? [])
    .filter((g) => !gradeSearch || gradeKey(g).includes(gradeSearch))
    .sort(
      (a, b) =>
        gradeRank(a) - gradeRank(b) || a.localeCompare(b)
    );

  const gradeButtons = grade
    ? [grade, ...suggestedGrades.filter((g) => g !== grade)]
    : suggestedGrades;

  const params = new URLSearchParams({
    category,
    ...(grade ? { grade } : {}),
    ...(q ? { q } : {}),
  }).toString();

  const stock = useQuery({
    queryKey: ["stock", category, grade, q],

    queryFn: () => api<StockItem[]>(`/stock?${params}`),

    select: (items) => {
      const visible = showZeroStock
        ? items
        : items.filter(
            (item) => Math.round(item.weight_mt * 1000) !== 0
          );

      const searchingByGrade =
        gradeSearch &&
        visible.some((item) =>
          gradeKey(item.grade).includes(gradeSearch)
        );

      if (!grade && !searchingByGrade) return visible;

      return [...visible].sort(
        (a, b) =>
          a.width - b.width ||
          a.thickness - b.thickness ||
          (a.length ?? 0) - (b.length ?? 0)
      );
    },
  });

  const refresh = () => {
    summary.refetch();
    grades.refetch();
    stock.refetch();
  };

  const listTotal = (stock.data ?? []).reduce(
    (s, i) => s + i.weight_mt,
    0
  );

  const qc = useQueryClient();

  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState(false);
  const [moveChoices, setMoveChoices] = useState(false);
  const [mergeItems, setMergeItems] = useState<StockItem[] | null>(
    null
  );

  const visibleSel = (stock.data ?? []).filter((i) =>
    selected.has(i.item_id)
  );

  const selTotal =
    visibleSel.reduce(
      (s, i) => s + Math.round(i.weight_mt * 1000),
      0
    ) / 1000;

  const mergeAvailable =
    visibleSel.length >= 2 && visibleSel.length <= 500;

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);

      if (n.has(id)) n.delete(id);
      else n.add(id);

      return n;
    });

  const exitSelect = useCallback(() => {
    setSelectMode(false);
    setSelected(new Set());
    setMoveChoices(false);
    setMergeItems(null);
  }, []);

  useFocusEffect(useCallback(() => exitSelect, [exitSelect]));

  const allSelected =
    !!stock.data?.length &&
    visibleSel.length === stock.data.length;

  const mergeSelected = async (request: MergeStockRequest) => {
    const result = await api<MergeStockResult>("/stock/merge", {
      method: "POST",
      body: request,
    });

    for (const id of request.item_ids) {
      qc.removeQueries({
        queryKey: ["item", id],
        exact: true,
      });
    }

    void qc.invalidateQueries();

    toast(
      `${result.merged_items} items merged into ${sizeLabel(
        result.target
      )} · ${result.target.grade} · ${fmtMT(result.total_mt)} MT`
    );

    exitSelect();
  };

  const moveSelected = async (to: Category) => {
    if (!visibleSel.length) {
      return toast("Select at least one item", "error");
    }

    setMoving(true);

    try {
      const res = await api<{
        moved: number;
        skipped: number;
        total_mt: number;
      }>("/stock/transfer-bulk", {
        method: "POST",
        body: {
          item_ids: visibleSel.map((i) => i.item_id),
          to_category: to,
        },
      });

      qc.invalidateQueries();

      toast(
        `${res.moved} item${
          res.moved === 1 ? "" : "s"
        } · ${fmtMT(res.total_mt)} MT moved to ${
          CATEGORY_LABELS[to]
        }` +
          (res.skipped
            ? ` · ${res.skipped} skipped (zero balance)`
            : "")
      );

      exitSelect();
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setMoving(false);
    }
  };

  return (
    <View style={styles.root} testID="stock-screen">
      <View
        style={[
          styles.header,
          { paddingTop: insets.top + spacing.md },
        ]}
      >
        <View style={styles.titleRow}>
          <Text style={styles.title}>STOCK</Text>

          <View style={styles.titleLeft}>
            <Pressable
              testID="stock-sign-out-button"
              accessibilityRole="button"
              accessibilityLabel="Sign out"
              disabled={signingOut}
              onPress={signOutFromHeader}
              style={[
                styles.importBtn,
                signingOut && { opacity: 0.5 },
              ]}
              hitSlop={6}
            >
              <MaterialDesignIcons
                name="logout"
                size={18}
                color={colors.onSurface}
              />

              <Text style={styles.importText}>
                {signingOut ? "SIGNING OUT…" : "SIGN OUT"}
              </Text>
            </Pressable>

            {can("opening_import") && (
              <Pressable
                testID="import-stock-button"
                onPress={() => router.push("/import-stock")}
                style={styles.importBtn}
                hitSlop={6}
              >
                <MaterialDesignIcons
                  name="file-upload-outline"
                  size={18}
                  color={colors.onSurface}
                />

                <Text style={styles.importText}>IMPORT</Text>
              </Pressable>
            )}

            {can("export_pdf") && (
              <Pressable
                testID="export-excel-button"
                onPress={exportExcel}
                disabled={exporting}
                style={styles.importBtn}
                hitSlop={6}
              >
                {exporting ? (
                  <ActivityIndicator
                    size="small"
                    color={colors.onSurface}
                  />
                ) : (
                  <MaterialDesignIcons
                    name="microsoft-excel"
                    size={18}
                    color={colors.onSurface}
                  />
                )}

                <Text style={styles.importText}>EXCEL</Text>
              </Pressable>
            )}
          </View>
        </View>

        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>TOTAL STOCK</Text>

          <Text
            style={styles.grand}
            testID="grand-total"
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {summary.data
              ? fmtMT(summary.data.grand_total)
              : "—"}{" "}
            <Text style={styles.unit}>MT</Text>
          </Text>
        </View>

        <View style={styles.todayRow}>
          <View style={styles.todayCell}>
            <Text style={styles.todayLabel}>PROD. TODAY</Text>

            <Text
              style={[styles.todayVal, { color: colors.success }]}
              testID="production-today"
            >
              +
              {summary.data
                ? fmtMT(summary.data.production_today)
                : "0.000"}
            </Text>
          </View>

          <View style={[styles.todayCell, styles.todayCellRight]}>
            <Text style={styles.todayLabel}>PURCHASE</Text>

            <Text
              style={[styles.todayVal, { color: colors.info }]}
              testID="purchase-today"
            >
              +
              {summary.data
                ? fmtMT(summary.data.purchase_today)
                : "0.000"}
            </Text>
          </View>

          <View style={[styles.todayCell, styles.todayCellRight]}>
            <Text style={styles.todayLabel}>SALE TODAY</Text>

            <Text
              style={[styles.todayVal, { color: colors.error }]}
              testID="sale-today"
            >
              −
              {summary.data
                ? fmtMT(summary.data.sale_today)
                : "0.000"}
            </Text>
          </View>
        </View>

        <View style={styles.segment}>
          {CATS.map((c) => {
            const active = c === category;

            return (
              <Pressable
                key={c}
                testID={`category-tab-${c}`}
                onPress={() => {
                  setCategory(c);
                  exitSelect();
                }}
                style={[
                  styles.segBtn,
                  active && styles.segBtnActive,
                ]}
              >
                <Text
                  style={[
                    styles.segText,
                    active && styles.segTextActive,
                  ]}
                  numberOfLines={2}
                >
                  {CATEGORY_LABELS[c].toUpperCase()}
                </Text>

                <Text
                  style={[
                    styles.segVal,
                    active && styles.segTextActive,
                  ]}
                >
                  {summary.data
                    ? fmtMT(summary.data.totals[c] ?? 0)
                    : "—"}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.search}>
          <MaterialDesignIcons
            name="magnify"
            size={20}
            color={colors.muted}
          />

          <TextInput
            testID="stock-search-input"
            value={q}
            onChangeText={(v) => {
              setQ(v);
              exitSelect();
            }}
            placeholder="Search size or grade"
            placeholderTextColor={colors.muted}
            style={styles.searchInput}
            autoCapitalize="none"
          />

          {q ? (
            <Pressable
              testID="clear-search-button"
              onPress={() => {
                setQ("");
                exitSelect();
              }}
              hitSlop={10}
            >
              <MaterialDesignIcons
                name="close"
                size={18}
                color={colors.muted}
              />
            </Pressable>
          ) : null}

          <Pressable
            testID="show-zero-stock-button"
            accessibilityRole="checkbox"
            accessibilityLabel="Show zero stock"
            accessibilityState={{ checked: showZeroStock }}
            onPress={() => {
              setShowZeroStock((previous) => !previous);
              exitSelect();
            }}
            style={[
              styles.chip,
              showZeroStock && styles.chipActive,
            ]}
          >
            <Text
              style={[
                styles.chipText,
                showZeroStock && styles.chipTextActive,
              ]}
            >
              SHOW ZERO
            </Text>
          </Pressable>
        </View>

        <ScrollView
          key={gradeSearch}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.chipRow}
          contentContainerStyle={styles.chipRowContent}
        >
          {[null, ...gradeButtons].map((g) => {
            const active = g === grade;

            return (
              <Pressable
                key={g ?? "all"}
                testID={`grade-chip-${g ?? "all"}`}
                onPress={() => {
                  setGrade(g);
                  exitSelect();
                }}
                style={[
                  styles.chip,
                  active && styles.chipActive,
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    active && styles.chipTextActive,
                  ]}
                >
                  {g ?? "ALL GRADES"}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {stock.isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator
            color={colors.brand}
            size="large"
          />
        </View>
      ) : stock.isError ? (
        <View style={styles.center}>
          <Text style={styles.emptyText}>
            {(stock.error as Error).message}
          </Text>

          <Pressable
            testID="stock-retry-button"
            style={styles.outlineBtn}
            onPress={refresh}
          >
            <Text style={styles.outlineBtnText}>RETRY</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          testID="stock-list"
          stickyHeaderIndices={
            stock.data?.length ? [0] : undefined
          }
          data={stock.data}
          keyExtractor={(i) => i.item_id}
          refreshControl={
            <RefreshControl
              refreshing={stock.isRefetching}
              onRefresh={refresh}
              tintColor={colors.brand}
            />
          }
          contentContainerStyle={{
            paddingBottom:
              bottomChrome +
              (selectMode
                ? moveChoices
                  ? 220
                  : 170
                : 24),
          }}
          ListHeaderComponent={
            stock.data && stock.data.length > 0 ? (
              <View style={styles.listHead}>
                <Text
                  style={styles.listHeadText}
                  testID="list-head-summary"
                >
                  {selectMode
                    ? `${visibleSel.length} SELECTED · ${fmtMT(
                        selTotal
                      )} MT`
                    : `${stock.data.length} ITEMS · ${fmtMT(
                        listTotal
                      )} MT`}
                </Text>

                <View style={styles.headActions}>
                  {selectMode && (
                    <Pressable
                      testID="select-all-button"
                      hitSlop={12}
                      onPress={() =>
                        setSelected(
                          allSelected
                            ? new Set()
                            : new Set(
                                stock.data!.map(
                                  (i) => i.item_id
                                )
                              )
                        )
                      }
                    >
                      <Text style={styles.headLink}>
                        {allSelected ? "NONE" : "ALL"}
                      </Text>
                    </Pressable>
                  )}

                  {canSelect && (
                    <Pressable
                      testID="select-mode-button"
                      hitSlop={12}
                      disabled={moving}
                      onPress={() =>
                        selectMode
                          ? exitSelect()
                          : setSelectMode(true)
                      }
                    >
                      <Text style={styles.headLink}>
                        {selectMode
                          ? "CANCEL"
                          : "SELECT ITEMS"}
                      </Text>
                    </Pressable>
                  )}
                </View>
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.empty} testID="stock-empty">
              <MaterialDesignIcons
                name="clipboard-text-outline"
                size={56}
                color={colors.borderStrong}
              />

              <Text style={styles.emptyTitle}>
                No stock records found
              </Text>

              <Text style={styles.emptyText}>
                {!showZeroStock
                  ? "Turn on Show Zero to include items with no balance."
                  : "Try another category or clear the search and grade filters."}
              </Text>
            </View>
          }
          renderItem={({ item, index }) => {
            const isSel = selected.has(item.item_id);

            return (
              <Animated.View
                entering={FadeInDown.delay(
                  Math.min(index, 10) * 30
                )}
              >
                <Pressable
                  testID={`stock-item-${item.item_id}`}
                  onPress={() =>
                    selectMode
                      ? toggle(item.item_id)
                      : router.push(`/item/${item.item_id}`)
                  }
                  onLongPress={
                    canSelect
                      ? () => {
                          setSelectMode(true);
                          toggle(item.item_id);
                        }
                      : undefined
                  }
                  style={({ pressed }) => [
                    styles.row,
                    isSel && {
                      backgroundColor: colors.brandTertiary,
                    },
                    pressed &&
                      !isSel && {
                        backgroundColor:
                          colors.surfaceSecondary,
                      },
                  ]}
                >
                  {selectMode && (
                    <MaterialDesignIcons
                      testID={`stock-item-check-${item.item_id}`}
                      name={
                        isSel
                          ? "checkbox-marked"
                          : "checkbox-blank-outline"
                      }
                      size={24}
                      color={
                        isSel
                          ? colors.brandPrimary
                          : colors.muted
                      }
                      style={{ marginRight: spacing.md }}
                    />
                  )}

                  <View style={styles.rowLeft}>
                    <Text style={styles.size}>
                      {sizeLabel(item)}
                    </Text>

                    <View style={styles.gradeTag}>
                      <Text style={styles.gradeText}>
                        {item.grade}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.rowRight}>
                    <Text
                      style={[
                        styles.weight,
                        item.weight_mt === 0 && {
                          color: colors.muted,
                        },
                        item.weight_mt < 0 && {
                          color: colors.error,
                        },
                      ]}
                    >
                      {fmtMT(item.weight_mt)}
                    </Text>

                    <Text style={styles.unit}>MT</Text>
                  </View>

                  {!selectMode && (
                    <MaterialDesignIcons
                      name="chevron-right"
                      size={22}
                      color={colors.muted}
                    />
                  )}
                </Pressable>
              </Animated.View>
            );
          }}
        />
      )}

      {selectMode ? (
        <View
          style={[
            styles.moveBar,
            { bottom: bottomChrome + 16 },
          ]}
          testID="bulk-move-bar"
        >
          <Text style={styles.moveLabel}>
            {moving
              ? "MOVING…"
              : `${visibleSel.length} SELECTED · ${fmtMT(
                  selTotal
                )} MT`}
          </Text>

          <View style={styles.moveRow}>
            {can("transfer") && (
              <Pressable
                accessibilityRole="button"
                testID="bulk-move-button"
                disabled={moving || !visibleSel.length}
                onPress={() =>
                  setMoveChoices((open) => !open)
                }
                style={({ pressed }) => [
                  styles.moveBtn,
                  styles.bulkAction,
                  (moving || !visibleSel.length) && {
                    opacity: 0.5,
                  },
                  pressed && { opacity: 0.8 },
                ]}
              >
                <MaterialDesignIcons
                  name="swap-horizontal"
                  size={20}
                  color={colors.onBrandPrimary}
                />

                <Text style={styles.moveBtnText}>MOVE</Text>
              </Pressable>
            )}

            {canMerge && (
              <Pressable
                accessibilityRole="button"
                testID="bulk-merge-button"
                disabled={moving || !mergeAvailable}
                onPress={() => {
                  setMoveChoices(false);
                  setMergeItems([...visibleSel]);
                }}
                style={({ pressed }) => [
                  styles.moveBtn,
                  styles.bulkAction,
                  (moving || !mergeAvailable) && {
                    opacity: 0.5,
                  },
                  pressed && { opacity: 0.8 },
                ]}
              >
                <MaterialDesignIcons
                  name="merge"
                  size={20}
                  color={colors.onBrandPrimary}
                />

                <Text style={styles.moveBtnText}>MERGE</Text>
              </Pressable>
            )}
          </View>

          {canMerge && visibleSel.length < 2 && (
            <Text style={styles.moveHint}>
              Select 2 or more items to merge.
            </Text>
          )}

          {canMerge && visibleSel.length > 500 && (
            <Text style={styles.moveHint}>
              Select up to 500 items to merge at once.
            </Text>
          )}

          {moveChoices && can("transfer") && (
            <>
              <Text style={styles.moveLabel}>MOVE TO</Text>

              <View style={styles.moveRow}>
                {CATS.filter((c) => c !== category).map(
                  (c) => (
                    <Pressable
                      key={c}
                      testID={`bulk-move-to-${c}`}
                      disabled={
                        moving || !visibleSel.length
                      }
                      onPress={() => moveSelected(c)}
                      style={({ pressed }) => [
                        styles.moveBtn,
                        (!visibleSel.length || moving) && {
                          opacity: 0.5,
                        },
                        pressed && { opacity: 0.8 },
                      ]}
                    >
                      <Text
                        style={styles.moveBtnText}
                        numberOfLines={1}
                      >
                        {CATEGORY_LABELS[c].toUpperCase()}
                      </Text>
                    </Pressable>
                  )
                )}
              </View>
            </>
          )}
        </View>
      ) : null}

      {mergeItems && (
        <MergeStockSheet
          items={mergeItems}
          onMerge={mergeSelected}
          onClose={() => {
            setMergeItems(null);
            refresh();
          }}
        />
      )}

      {/* Opening stock date and grade selection dialog for Excel */}
      {showExportDate && (
        <View style={styles.exportOverlay}>
          <Pressable
            style={styles.exportBackdrop}
            onPress={() =>
              !exporting && setShowExportDate(false)
            }
          />

          <View style={styles.exportDialog}>
            <Text style={styles.exportTitle}>
              OPENING STOCK DATE
            </Text>

            <DateField
              label="Enter opening stock date"
              value={exportDate}
              onChangeText={setExportDate}
              testID="stock-export-date"
            />

            <Text style={styles.exportGradeLabel}>
              SELECT GRADES
            </Text>

            <View style={styles.exportGradeActions}>
              <Pressable
                testID="export-all-grades"
                accessibilityRole="button"
                onPress={() => setExportGrades([])}
                style={[
                  styles.exportGradeChip,
                  exportGrades.length === 0 &&
                    styles.exportGradeChipActive,
                ]}
              >
                <Text style={styles.exportGradeChipText}>
                  {exportGrades.length === 0 ? "✓ " : ""}
                  ALL GRADES
                </Text>
              </Pressable>

              <Text style={styles.exportGradeCount}>
                {exportGrades.length === 0
                  ? "All grades included"
                  : `${exportGrades.length} selected`}
              </Text>
            </View>

            <ScrollView
              style={styles.exportGradeList}
              contentContainerStyle={styles.exportGradeListContent}
              nestedScrollEnabled
            >
              {(grades.data ?? []).map((g) => {
                const active = exportGrades.some(
                  (item) => gradeKey(item) === gradeKey(g)
                );

                return (
                  <Pressable
                    key={g}
                    testID={`export-grade-${g}`}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: active }}
                    onPress={() => toggleExportGrade(g)}
                    style={styles.exportGradeOption}
                  >
                    <MaterialDesignIcons
                      name={
                        active
                          ? "checkbox-marked"
                          : "checkbox-blank-outline"
                      }
                      size={21}
                      color={
                        active
                          ? colors.brandPrimary
                          : colors.muted
                      }
                    />

                    <Text style={styles.exportGradeOptionText}>
                      {g}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Text style={styles.exportNote}>
              Closing stock will be calculated up to the previous day.
            </Text>

            <View style={styles.exportActions}>
              <Pressable
                testID="cancel-stock-export"
                disabled={exporting}
                onPress={() => setShowExportDate(false)}
                style={styles.exportCancel}
              >
                <Text style={styles.exportCancelText}>
                  CANCEL
                </Text>
              </Pressable>

              <Pressable
                testID="confirm-stock-export"
                disabled={exporting}
                onPress={confirmExportExcel}
                style={[
                  styles.exportConfirm,
                  exporting && { opacity: 0.6 },
                ]}
              >
                {exporting ? (
                  <ActivityIndicator
                    size="small"
                    color={colors.onBrandPrimary}
                  />
                ) : (
                  <Text style={styles.exportConfirmText}>
                    EXPORT EXCEL
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: {
    flex: 1,
    backgroundColor: c.surface,
  },

  exportOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 100,
    justifyContent: "center",
    alignItems: "center",
    padding: spacing.lg,
  },

  exportBackdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,0.55)",
  },

  exportDialog: {
    width: "100%",
    maxWidth: 420,
    maxHeight: "90%",
    backgroundColor: c.surface,
    padding: spacing.lg,
    borderWidth: 2,
    borderColor: c.onSurface,
    gap: spacing.md,
  },

  exportTitle: {
    fontSize: font.lg,
    fontWeight: "900",
    color: c.onSurface,
  },

  exportGradeLabel: {
    fontSize: 12,
    fontWeight: "900",
    color: c.onSurface,
    marginTop: spacing.xs,
  },

  exportGradeActions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },

  exportGradeChip: {
    borderWidth: 1,
    borderColor: c.borderStrong,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },

  exportGradeChipActive: {
    borderColor: c.brandPrimary,
    backgroundColor: c.brandTertiary,
  },

  exportGradeChipText: {
    fontSize: 11,
    fontWeight: "900",
    color: c.onSurface,
  },

  exportGradeCount: {
    fontSize: 11,
    color: c.muted,
  },

  exportGradeList: {
    maxHeight: 150,
    borderWidth: 1,
    borderColor: c.border,
  },

  exportGradeListContent: {
    paddingHorizontal: spacing.sm,
  },

  exportGradeOption: {
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
    paddingVertical: spacing.xs,
  },

  exportGradeOptionText: {
    color: c.onSurface,
    fontSize: font.sm,
    fontWeight: "700",
  },

  exportNote: {
    fontSize: 12,
    color: c.muted,
    marginTop: -spacing.sm,
  },

  exportActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: spacing.md,
    marginTop: spacing.sm,
  },

  exportCancel: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
  },

  exportConfirm: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    backgroundColor: c.brandPrimary,
    minWidth: 120,
    alignItems: "center",
  },

  exportCancelText: {
    color: c.onSurface,
    fontWeight: "800",
  },

  exportConfirmText: {
    color: c.onBrandPrimary,
    fontWeight: "800",
  },

  header: {
    backgroundColor: c.surface,
    borderBottomWidth: 2,
    borderBottomColor: c.onSurface,
  },

  titleRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    rowGap: spacing.sm,
    columnGap: spacing.md,
    alignItems: "flex-end",
    justifyContent: "space-between",
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.sm,
  },

  title: {
    fontSize: 32,
    fontWeight: "900",
    color: c.onSurface,
    letterSpacing: -1,
  },

  titleLeft: {
    flexDirection: "row",
    flexWrap: "wrap",
    maxWidth: "100%",
    alignItems: "center",
    gap: spacing.sm,
  },

  importBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1.5,
    borderColor: c.onSurface,
    paddingHorizontal: spacing.sm,
    height: 32,
  },

  importText: {
    fontSize: 11,
    fontWeight: "900",
    color: c.onSurface,
    letterSpacing: 0.5,
  },

  headActions: {
    flexDirection: "row",
    gap: spacing.lg,
  },

  headLink: {
    fontSize: 12,
    fontWeight: "900",
    color: c.brandPrimary,
    letterSpacing: 1,
    paddingVertical: spacing.sm,
  },

  moveBar: {
    position: "absolute",
    left: spacing.lg,
    right: spacing.lg,
    backgroundColor: c.surfaceInverse,
    padding: spacing.md,
    gap: spacing.sm,
    borderWidth: 2,
    borderColor: c.onSurface,
  },

  moveLabel: {
    color: c.onSurfaceInverse,
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 1,
  },

  moveRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },

  bulkAction: {
    flexDirection: "row",
    gap: spacing.sm,
  },

  moveHint: {
    color: c.onSurfaceInverse,
    fontSize: 11,
  },

  moveBtn: {
    flex: 1,
    height: 48,
    backgroundColor: c.brandPrimary,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.xs,
  },

  moveBtnText: {
    color: c.onBrandPrimary,
    fontWeight: "900",
    fontSize: font.sm,
    letterSpacing: 0.5,
  },

  grand: {
    flexShrink: 1,
    fontSize: font.xxl,
    fontWeight: "800",
    color: c.brandPrimary,
    fontFamily: mono,
  },

  totalRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.md,
  },

  totalLabel: {
    fontSize: 11,
    fontWeight: "900",
    color: c.muted,
    letterSpacing: 1.5,
  },

  unit: {
    fontSize: font.sm,
    color: c.muted,
    fontWeight: "700",
  },

  todayRow: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: c.border,
  },

  todayCell: {
    flex: 1,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },

  todayCellRight: {
    borderLeftWidth: 1,
    borderLeftColor: c.border,
  },

  todayLabel: {
    fontSize: 10,
    fontWeight: "800",
    color: c.muted,
    letterSpacing: 1,
  },

  todayVal: {
    fontSize: font.base,
    fontWeight: "800",
    fontFamily: mono,
    marginTop: 2,
  },

  segment: {
    flexDirection: "row",
    marginHorizontal: spacing.lg,
    marginTop: spacing.md,
    borderWidth: 2,
    borderColor: c.onSurface,
  },

  segBtn: {
    flex: 1,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    alignItems: "center",
    minHeight: 48,
    justifyContent: "center",
  },

  segBtnActive: {
    backgroundColor: c.onSurface,
  },

  segText: {
    fontSize: 10,
    fontWeight: "800",
    color: c.onSurface,
    letterSpacing: 0.5,
  },

  segVal: {
    fontSize: font.sm,
    fontFamily: mono,
    fontWeight: "700",
    color: c.onSurfaceTertiary,
    marginTop: 2,
  },

  segTextActive: {
    color: c.surface,
  },

  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    height: 44,
    backgroundColor: c.surfaceSecondary,
    borderWidth: 1,
    borderColor: c.borderStrong,
  },

  searchInput: {
    flex: 1,
    fontSize: font.base,
    color: c.onSurface,
    height: 44,
  },

  chipRow: {
    height: 56,
    flexGrow: 0,
  },

  chipRowContent: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    alignItems: "center",
  },

  chip: {
    height: 36,
    flexShrink: 0,
    paddingHorizontal: spacing.md,
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },

  chipActive: {
    borderColor: c.brandPrimary,
    backgroundColor: c.brandTertiary,
  },

  chipText: {
    fontSize: font.sm,
    fontWeight: "700",
    color: c.onSurfaceTertiary,
  },

  chipTextActive: {
    color: c.onBrandTertiary,
  },

  listHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: c.surfaceSecondary,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },

  listHeadText: {
    fontSize: 11,
    fontWeight: "800",
    color: c.muted,
    letterSpacing: 1,
    fontFamily: mono,
  },

  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: spacing.md,
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
    minHeight: 64,
  },

  rowLeft: {
    flex: 1,
    gap: spacing.xs,
  },

  size: {
    fontSize: font.lg,
    fontWeight: "800",
    color: c.onSurface,
    fontFamily: mono,
  },

  gradeTag: {
    alignSelf: "flex-start",
    backgroundColor: c.surfaceInverse,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },

  gradeText: {
    fontSize: 11,
    fontWeight: "800",
    color: c.onSurfaceInverse,
    letterSpacing: 0.5,
  },

  rowRight: {
    alignItems: "flex-end",
    marginRight: spacing.xs,
  },

  weight: {
    fontSize: font.xl,
    fontWeight: "800",
    color: c.onSurface,
    fontFamily: mono,
  },

  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: spacing.xl,
    gap: spacing.md,
  },

  empty: {
    alignItems: "center",
    padding: spacing.xxl,
    gap: spacing.sm,
  },

  emptyTitle: {
    fontSize: font.lg,
    fontWeight: "800",
    color: c.onSurface,
  },

  emptyText: {
    fontSize: font.base,
    color: c.muted,
    textAlign: "center",
  },

  outlineBtn: {
    borderWidth: 2,
    borderColor: c.onSurface,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
  },

  outlineBtnText: {
    fontWeight: "800",
    color: c.onSurface,
  },
}));

// Keep the list mounted so tab switches and item edits preserve its scroll position.
export default StockTab;

