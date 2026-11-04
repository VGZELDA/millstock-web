import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, Pressable, Text, View } from "react-native";

import { api, API_BASE, getApiToken } from "@/src/api";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";
import { uploadForm } from "@/src/utils/upload";
import { prepareScanImage } from "@/src/utils/scan-image";
import { waitForPhotoScan, type PhotoExtraction, type PhotoJob } from "@/src/utils/photo-job";

export type Extracted = PhotoExtraction;

export function PhotoScan({ onResult, onError }: { onResult: (d: Extracted) => void; onError: (msg: string) => void }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [progress, setProgress] = useState("Preparing photo…");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, []);

  const send = async (asset: ImagePicker.ImagePickerAsset) => {
    if (active.current) return;
    const controller = new AbortController(); active.current = controller;
    setBusy(true);
    setProgress("Preparing photo…");
    let cleanup = () => {};
    try {
      const prepared = await prepareScanImage({ uri: asset.uri, name: asset.fileName ?? "sheet.jpg", mimeType: asset.mimeType ?? "image/jpeg" });
      cleanup = prepared.cleanup;
      if (controller.signal.aborted) return;
      setProgress("Uploading photo…");
      const resp = await uploadForm(`${API_BASE}/entries/extract`, {
        files: { file: prepared.file },
        headers: { Authorization: `Bearer ${getApiToken()}` },
        signal: controller.signal,
      });
      let data: any;
      try { data = await resp.json(); }
      catch { throw new Error(resp.status === 504 ? "The photo upload timed out. Please retry; if it repeats, check Netlify’s api function logs." : `Photo service returned an unreadable response (HTTP ${resp.status}). Please try again; if it repeats, check the Netlify api function logs.`); }
      if (!resp.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Could not read the photo");
      // Accept the previous synchronous format during rolling deployments too.
      if (data && Array.isArray(data.rows)) onResult(data);
      else {
        if (resp.status !== 202 || typeof data?.job_id !== "string") throw new Error("The photo reader did not start. Refresh the app and try again.");
        setProgress("Waiting for photo reader…");
        const result = await waitForPhotoScan(signal => api<PhotoJob>(`/entries/extract/${data.job_id}`, { signal }),
          status => setProgress(status === "queued" ? "Waiting for photo reader…" : "Reading photo… This may take a few minutes."), controller.signal);
        if (!controller.signal.aborted) onResult(result);
      }
    } catch (e: any) {
      if (!controller.signal.aborted) onError(e.message ?? "Could not read the photo");
    } finally {
      cleanup();
      if (!controller.signal.aborted) setBusy(false);
      if (active.current === controller) active.current = null;
    }
  };

  const camera = async () => {
    let perm = await ImagePicker.getCameraPermissionsAsync();
    if (!perm.granted && perm.canAskAgain) perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      setBlocked(!perm.canAskAgain);
      onError(perm.canAskAgain ? "Camera access is needed to scan a register." : "Camera access is blocked. Enable it in Settings, or use Gallery.");
      return;
    }
    setBlocked(false);
    const res = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1 });
    if (!res.canceled && res.assets[0]) send(res.assets[0]);
  };

  const gallery = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 });
    if (!res.canceled && res.assets[0]) send(res.assets[0]);
  };

  return (
    <View style={styles.box} testID="photo-scan">
      <View style={styles.head}>
        <MaterialDesignIcons name="text-recognition" size={22} color={colors.onBrandTertiary} />
        <Text style={styles.title}>READ FROM PHOTO</Text>
      </View>
      <Text style={styles.hint}>Photo of a handwritten or printed register — size, grade and weight are filled in below for you to check.</Text>
      {busy ? (
        <View style={styles.busy} testID="photo-scan-busy">
          <ActivityIndicator color={colors.brandPrimary} />
          <Text style={[styles.busyText, { flex: 1 }]}>{progress}</Text>
        </View>
      ) : (
        <View style={styles.row}>
          <Pressable testID="photo-scan-camera-button" onPress={camera} style={({ pressed }) => [styles.btn, pressed && { opacity: 0.8 }]}>
            <MaterialDesignIcons name="camera-outline" size={20} color={colors.onSurface} />
            <Text style={styles.btnText}>CAMERA</Text>
          </Pressable>
          <Pressable testID="photo-scan-gallery-button" onPress={gallery} style={({ pressed }) => [styles.btn, pressed && { opacity: 0.8 }]}>
            <MaterialDesignIcons name="image-outline" size={20} color={colors.onSurface} />
            <Text style={styles.btnText}>GALLERY</Text>
          </Pressable>
        </View>
      )}
      {blocked && (
        <Pressable testID="photo-scan-open-settings" onPress={() => Linking.openSettings()} style={styles.settings}>
          <Text style={styles.settingsText}>OPEN SETTINGS</Text>
        </Pressable>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  box: { borderWidth: 2, borderColor: c.brandPrimary, backgroundColor: c.brandTertiary, padding: spacing.md, gap: spacing.sm },
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  title: { fontSize: font.sm, fontWeight: "900", letterSpacing: 1, color: c.onBrandTertiary },
  hint: { fontSize: font.sm, color: c.onBrandTertiary },
  row: { flexDirection: "row", gap: spacing.sm },
  btn: { flex: 1, height: 48, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  btnText: { fontWeight: "900", color: c.onSurface, letterSpacing: 1 },
  busy: { height: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  busyText: { fontWeight: "800", color: c.onBrandTertiary },
  settings: { height: 44, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceInverse },
  settingsText: { color: c.onSurfaceInverse, fontWeight: "900", letterSpacing: 1 },
}));
