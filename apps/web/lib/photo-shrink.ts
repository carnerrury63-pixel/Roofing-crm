/** Phone photos are shrunk in the browser before upload: a full image and a small preview. */

async function toJpeg(file: Blob, maxSide: number, quality: number): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  } catch {
    return null;
  }
}

/** The photo at most 1600 pixels on its long side, and a 400-pixel preview. */
export async function shrinkPhoto(file: File): Promise<{ full: Blob; thumb: Blob | null }> {
  const full = (await toJpeg(file, 1600, 0.82)) ?? file;
  const thumb = await toJpeg(file, 400, 0.72);
  return { full, thumb };
}
