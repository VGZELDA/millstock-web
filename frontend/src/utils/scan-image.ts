type ScanFile = { uri: string; name?: string; mimeType?: string };

// Web supplies the browser normalization in scan-image.web.ts.
export async function prepareScanImage(file: ScanFile) {
  return { file, cleanup: () => {} };
}
