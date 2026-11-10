import { useIsFocused } from "expo-router";
import type { ComponentType } from "react";

/** Keep the route in navigation, but discard its UI state whenever focus leaves.
 * Auth/query providers stay outside this boundary; saved business data is untouched.
 * Unmounting also runs photo/pending-review cleanup and resets scroll positions.
 */
export function resetOnLeave(Screen: ComponentType) {
  return function ResetOnLeaveScreen() {
    const focused = useIsFocused();
    return focused ? <Screen /> : null;
  };
}
