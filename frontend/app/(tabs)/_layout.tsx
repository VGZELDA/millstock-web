
import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import { Tabs, usePathname } from "expo-router";
import { NativeTabs } from "expo-router/unstable-native-tabs";
import { useEffect } from "react";
import { Platform } from "react-native";

import { useAuth } from "@/src/auth";
import { canSeeAddTab, canSeeStockTab } from "@/src/home";
import { usesNativeTabs } from "@/src/navigation";
import { useCan } from "@/src/perms";
import { useTheme } from "@/src/theme";

export default function TabsLayout() {
  const { colors } = useTheme();
  const { user, refreshUser } = useAuth();
  const can = useCan();
  const pathname = usePathname();

  useEffect(() => {
    refreshUser();
  }, [pathname, refreshUser]);

  const showAdd = !!user && canSeeAddTab(user);
  const showStock = !!user && canSeeStockTab(user);
  const showHistory = can("view_history");

  // Historical stock reports require both permissions in the database.
  const showReports = can("view_history") && can("view_stock");

  if (usesNativeTabs) {
    return (
      <NativeTabs tintColor={colors.brandPrimary}>
        <NativeTabs.Trigger name="add" hidden={!showAdd}>
          <NativeTabs.Trigger.Icon sf="plus.circle.fill" />
          <NativeTabs.Trigger.Label>Add</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>

        <NativeTabs.Trigger name="stock" hidden={!showStock}>
          <NativeTabs.Trigger.Icon sf="shippingbox.fill" />
          <NativeTabs.Trigger.Label>Stock</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>

        <NativeTabs.Trigger name="history" hidden={!showHistory}>
          <NativeTabs.Trigger.Icon sf="clock.fill" />
          <NativeTabs.Trigger.Label>History</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>

        <NativeTabs.Trigger name="reports" hidden={!showReports}>
          <NativeTabs.Trigger.Icon sf="doc.text.fill" />
          <NativeTabs.Trigger.Label>Reports</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>

        <NativeTabs.Trigger name="profile">
          <NativeTabs.Trigger.Icon sf="person.fill" />
          <NativeTabs.Trigger.Label>Profile</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
    );
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.onSurface,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.onSurface,
          borderTopWidth: 2,
          ...(Platform.OS === "web" ? { height: 64 } : {}),
        },
        tabBarItemStyle: { alignSelf: "center" },
        tabBarLabelStyle: {
          fontWeight: "800",
          fontSize: 11,
          letterSpacing: 0.5,
        },
      }}
    >
      <Tabs.Screen
        name="add"
        options={{
          title: "Add",
          tabBarLabelStyle: {
            color: colors.error,
            fontWeight: "800",
            fontSize: 11,
            letterSpacing: 0.5,
          },
          href: showAdd ? undefined : null,
          tabBarButtonTestID: "tab-add",
          tabBarIcon: ({ size }) => (
            <MaterialDesignIcons
              name="plus-circle-outline"
              color={colors.error}
              size={size}
            />
          ),
        }}
      />

      <Tabs.Screen
        name="stock"
        options={{
          title: "Stock",
          href: showStock ? undefined : null,
          tabBarButtonTestID: "tab-stock",
          tabBarIcon: ({ color, size }) => (
            <MaterialDesignIcons
              name="warehouse"
              color={color}
              size={size}
            />
          ),
        }}
      />

      <Tabs.Screen
        name="history"
        options={{
          title: "History",
          href: showHistory ? undefined : null,
          tabBarButtonTestID: "tab-history",
          tabBarIcon: ({ color, size }) => (
            <MaterialDesignIcons
              name="history"
              color={color}
              size={size}
            />
          ),
        }}
      />

      <Tabs.Screen
        name="reports"
        options={{
          title: "Reports",
          href: showReports ? undefined : null,
          tabBarButtonTestID: "tab-reports",
          tabBarIcon: ({ color, size }) => (
            <MaterialDesignIcons
              name="file-chart-outline"
              color={color}
              size={size}
            />
          ),
        }}
      />

      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          tabBarButtonTestID: "tab-profile",
          tabBarIcon: ({ color, size }) => (
            <MaterialDesignIcons
              name="account"
              color={color}
              size={size}
            />
          ),
        }}
      />
    </Tabs>
  );
}

