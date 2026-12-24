import { COVER_MAX_BYTES, COVER_MAX_PX } from "@hakerl/shared";

/** The browser could not draw or write the picture; the message says so in words. */
export class CoverError extends Error {}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(resolve, type, quality);
  });
}

/** Whether any pixel of the picture is not fully opaque. */
function hasTransparency(context: CanvasRenderingContext2D, width: number, height: number) {
  const { data } = context.getImageData(0, 0, width, height);
  for (let index = 3; index < data.length; index += 4) {
    if ((data[index] ?? 255) < 255) return true;
  }
  return false;
}

/**
 * Makes the small copy of a cover (C15, plan step 9): the picture as the
 * browser shows it (turned as its EXIF says), at most 640 × 640 px, as WebP with quality 0.8.
 * A browser that cannot write WebP gets JPEG on white, so that transparent parts do not turn
 * black; a transparent PNG that stays under 256 kB stays PNG. Drawing drops the metadata of
 * the photo, the place included.
 */
export async function makeCover(source: Blob): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(source, { imageOrientation: "from-image" });
  } catch {
    throw new CoverError("The picture cannot be read");
  }
  try {
    const scale = Math.min(1, COVER_MAX_PX / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new CoverError("No canvas to draw on");
    context.drawImage(bitmap, 0, 0, width, height);
    const fits = (blob: Blob | null, type: string): blob is Blob =>
      blob !== null && blob.type === type && blob.size > 0 && blob.size <= COVER_MAX_BYTES;

    if (source.type === "image/png" && hasTransparency(context, width, height)) {
      const png = await toBlob(canvas, "image/png");
      if (fits(png, "image/png")) return png;
    }
    for (const quality of [0.8, 0.6, 0.4]) {
      const webp = await toBlob(canvas, "image/webp", quality);
      // A browser without WebP writes PNG instead: then JPEG it is.
      if (webp?.type !== "image/webp") break;
      if (fits(webp, "image/webp")) return webp;
    }
    // JPEG has no transparency: white underneath.
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    for (const quality of [0.8, 0.6, 0.4]) {
      const jpeg = await toBlob(canvas, "image/jpeg", quality);
      if (fits(jpeg, "image/jpeg")) return jpeg;
    }
    throw new CoverError("The picture does not get small enough");
  } finally {
    bitmap.close();
  }
}
