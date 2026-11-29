/**
 * Shrink phone photographs before they leave the device.
 *
 * A 12 MB JPEG from a modern camera is fine for an invoice, wasteful for a
 * repair receipt on a weak uplink, and expensive in object storage. We keep
 * HEIC and PDF untouched (no reliable browser decode for HEIC without a
 * library; PDFs are already documents).
 */

const MAX_EDGE_PX = 1600;
const JPEG_QUALITY = 0.82;

export interface CompressedImage {
  readonly blob: Blob;
  readonly contentType: string;
  readonly fileName: string;
}

function isCompressibleImage(contentType: string): boolean {
  return (
    contentType === "image/jpeg" || contentType === "image/png" || contentType === "image/webp"
  );
}

function renameToJpeg(fileName: string | null | undefined): string {
  if (!fileName || fileName.trim() === "") return "photo.jpg";
  return fileName.replace(/\.[^.]+$/u, "") + ".jpg";
}

/**
 * Returns a JPEG under the edge limit when the browser can decode the image.
 * On failure (decode error, missing canvas) the original file is returned.
 */
export async function compressImageForUpload(file: File): Promise<CompressedImage> {
  if (!isCompressibleImage(file.type)) {
    return { blob: file, contentType: file.type, fileName: file.name };
  }

  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE_PX / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      return { blob: file, contentType: file.type, fileName: file.name };
    }
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((value) => resolve(value), "image/jpeg", JPEG_QUALITY);
    });

    if (!blob || blob.size >= file.size) {
      return { blob: file, contentType: file.type, fileName: file.name };
    }

    return {
      blob,
      contentType: "image/jpeg",
      fileName: renameToJpeg(file.name),
    };
  } catch {
    return { blob: file, contentType: file.type, fileName: file.name };
  }
}
