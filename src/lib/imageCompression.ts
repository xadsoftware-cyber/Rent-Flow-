export interface CompressOptions {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
  maxRawBytes?: number;
  forceJpeg?: boolean;
}

export const MAX_RAW_IMAGE_BYTES = 5 * 1024 * 1024;

export function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1);
  return Math.max(1, Math.floor((base64.length * 3) / 4));
}

export async function compressImageToDataUrl(
  file: File,
  options: CompressOptions = {}
): Promise<string> {
  const {
    maxWidth = 1600,
    maxHeight = 1600,
    quality = 0.8,
    maxRawBytes = MAX_RAW_IMAGE_BYTES,
    forceJpeg = false,
  } = options;

  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (PNG, JPG, or WebP).');
  }
  if (file.size > maxRawBytes) {
    const mb = (maxRawBytes / (1024 * 1024)).toFixed(0);
    throw new Error(`Image "${file.name}" exceeds the ${mb} MB raw file limit.`);
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    return rawDataUrl;
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error('Failed to decode image file.'));
    element.src = rawDataUrl;
  });

  let targetWidth = img.width;
  let targetHeight = img.height;

  if (targetWidth > maxWidth || targetHeight > maxHeight) {
    const ratio = Math.min(maxWidth / targetWidth, maxHeight / targetHeight);
    targetWidth = Math.max(1, Math.round(targetWidth * ratio));
    targetHeight = Math.max(1, Math.round(targetHeight * ratio));
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return rawDataUrl;
  }

  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
  const outputType = forceJpeg
    ? 'image/jpeg'
    : file.type === 'image/png'
    ? 'image/png'
    : 'image/jpeg';
  return canvas.toDataURL(outputType, quality);
}

export async function compressMaintenancePhoto(file: File): Promise<{
  name: string;
  mimeType: 'image/jpeg';
  sizeBytes: number;
  dataUrl: string;
}> {
  const dataUrl = await compressImageToDataUrl(file, {
    maxWidth: 1600,
    maxHeight: 1600,
    quality: 0.8,
    maxRawBytes: MAX_RAW_IMAGE_BYTES,
    forceJpeg: true,
  });
  const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
  return {
    name: `${baseName}.jpg`,
    mimeType: 'image/jpeg',
    sizeBytes: estimateDataUrlBytes(dataUrl),
    dataUrl,
  };
}
