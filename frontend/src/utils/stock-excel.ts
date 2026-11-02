import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";

import { API_BASE, getApiToken } from "@/src/api";

const MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Download the server-built one-page stock Excel and share it (native) or save it (web). */
export async function exportStockExcel() {
  const url = `${API_BASE}/stock/export.xlsx`;
  const headers = { Authorization: `Bearer ${getApiToken()}` };
  const d = new Date();
  const name = `Stock_Statement_${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}.xlsx`;

  if (Platform.OS === "web") {
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error("Could not create Excel");
    const href = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = href;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
    return;
  }

  const dest = new File(Paths.cache, name);
  if (dest.exists) dest.delete();
  const file = await File.downloadFileAsync(url, dest, { headers, idempotent: true });
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, { mimeType: MIME, UTI: "org.openxmlformats.spreadsheetml.sheet", dialogTitle: "Share stock statement" });
  } else {
    throw new Error("Sharing is not available on this device");
  }
}
