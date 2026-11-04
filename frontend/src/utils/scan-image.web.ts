type ScanFile = { uri: string; name?: string; mimeType?: string };
const MAX_BYTES = 3.5 * 1024 * 1024;
const MAX_EDGE = 3200;

export function fitScanDimensions(width: number, height: number, maxEdge = MAX_EDGE) {
  if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) throw new Error('This photo has invalid dimensions. Try another image.');
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Decode camera orientation and format locally, then upload a bounded, upright JPEG. */
export async function prepareScanImage(file: ScanFile) {
  const image = new Image();
  image.decoding = 'async';
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { image.src = ''; reject(new Error('Opening the photo took too long. Try a smaller image or save it as JPEG first.')); }, 20000);
    image.onload = () => { clearTimeout(timer); resolve(); };
    image.onerror = () => { clearTimeout(timer); reject(new Error('This browser could not open the camera photo. Save or export it as JPEG, or use your camera’s Most Compatible/JPEG format.')); };
    image.src = file.uri;
  });
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('This browser could not prepare the photo. Try another browser.');
  const encode = (quality: number) => new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not convert this photo to JPEG. Try another image.')), 'image/jpeg', quality);
  });
  try {
    let edge = MAX_EDGE;
    for (let attempt = 0; attempt < 4; attempt++) {
      const size = fitScanDimensions(image.naturalWidth, image.naturalHeight, edge);
      canvas.width = size.width; canvas.height = size.height;
      context.fillStyle = '#fff'; context.fillRect(0, 0, size.width, size.height);
      context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
      // The browser decodes EXIF orientation; drawing bakes it into fresh pixels.
      context.drawImage(image, 0, 0, size.width, size.height);
      const blob = await encode(attempt === 0 ? 0.94 : 0.88);
      if (blob.size <= MAX_BYTES) {
        const uri = URL.createObjectURL(blob);
        return { file: { uri, name: 'register.jpg', mimeType: 'image/jpeg' }, cleanup: () => URL.revokeObjectURL(uri) };
      }
      edge *= 0.8;
    }
    throw new Error('This photo is still too large. Crop it to one register page and try again.');
  } finally {
    image.onload = null; image.onerror = null; image.src = '';
    canvas.width = 0; canvas.height = 0;
  }
}
