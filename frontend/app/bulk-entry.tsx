import { useLocalSearchParams } from "expo-router";
import { BulkEntryForm } from "@/src/components/bulk-entry-form";
import { resetOnLeave } from "@/src/components/reset-on-leave";

function BulkEntry() {
  const { type } = useLocalSearchParams<{ type?: string }>();
  return <BulkEntryForm initialType={type} />;
}

export default resetOnLeave(BulkEntry);
