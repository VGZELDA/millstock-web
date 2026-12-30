
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";

import { API_BASE, getApiToken } from "@/src/api";

const MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export async function exportStockExcel(selectedDate: string) {
  const [year, month, day] = selectedDate.split("-");
  const name = `Stock_Statement_${day}-${month}-${year}.xlsx`;

  const url =
    `${API_BASE}/stock/export.xlsx?date=${encodeURIComponent(selectedDate)}`;

  const headers = {
    Authorization: `Bearer ${getApiToken()}`,
  };

  if (Platform.OS === "web") {
    const res = await fetch(url, { headers });

    if (!res.ok) {
      const error = await res.json().catch(() => null);
      throw new Error(error?.detail ?? "Could not create Excel");
    }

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

  const file = await File.downloadFileAsync(url, dest, {
    headers,
    idempotent: true,
  });

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, {
      mimeType: MIME,
      UTI: "org.openxmlformats.spreadsheetml.sheet",
      dialogTitle: "Share stock statement",
    });
  } else {
    throw new Error("Sharing is not available on this device");
  }
}
