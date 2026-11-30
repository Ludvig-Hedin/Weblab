/**
 * Weblab Studio: bounded WebP conversion for uploads, done in the editor's
 * own browser engine (no native tools, nothing leaves the Mac).
 *
 * Only JPEG and PNG are converted. GIF may be animated and SVG is vector, so
 * both stay as they are, as does anything already WebP or AVIF. The longest
 * side is capped so a 6000 px camera photo does not ship to a website, and a
 * result that is not smaller than the original keeps the original.
 *
 * Model: Claude Opus 5.5.
 */

/** The longest side Studio keeps, in pixels. */
export const WEBP_MAX_SIDE = 2560;
/** A quality that keeps photos clean at a fraction of the bytes. */
export const WEBP_QUALITY = 0.82;
/** Above this many pixels the image is left alone rather than decoded. */
export const WEBP_MAX_PIXELS = 60_000_000;

const CONVERTIBLE = new Set(["image/jpeg", "image/png"]);
const EXTENSION = /\.[a-z0-9]+$/i;

export interface WebpResult {
  /** The file to upload: the WebP, or the original when that is better. */
  file: File;
  /** Set when the file was converted. */
  from?: { bytes: number; type: string };
}

/** The size a picture is scaled to so its longest side fits the cap. */
export function boundedSize(
  width: number,
  height: number,
  max = WEBP_MAX_SIDE
): { height: number; width: number } {
  const longest = Math.max(width, height);
  if (longest <= max) {
    return { height, width };
  }
  const scale = max / longest;
  return {
    height: Math.max(1, Math.round(height * scale)),
    width: Math.max(1, Math.round(width * scale)),
  };
}

/** The upload name with a .webp extension. */
export function webpName(name: string): string {
  return EXTENSION.test(name)
    ? name.replace(EXTENSION, ".webp")
    : `${name}.webp`;
}

async function encode(
  bitmap: ImageBitmap,
  width: number,
  height: number
): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, width, height);
    return await canvas.convertToBlob({
      quality: WEBP_QUALITY,
      type: "image/webp",
    });
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, width, height);
  return await new Promise((resolve) =>
    canvas.toBlob(resolve, "image/webp", WEBP_QUALITY)
  );
}

/** Convert a JPEG or PNG to a bounded WebP when that makes it smaller. */
export async function toWebp(file: File): Promise<WebpResult> {
  if (!CONVERTIBLE.has(file.type) || typeof createImageBitmap !== "function") {
    return { file };
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { file };
  }
  try {
    if (bitmap.width * bitmap.height > WEBP_MAX_PIXELS) {
      return { file };
    }
    const { width, height } = boundedSize(bitmap.width, bitmap.height);
    const blob = await encode(bitmap, width, height);
    // An encoder that does not do WebP hands back PNG; keep the original.
    if (blob?.type !== "image/webp" || blob.size >= file.size) {
      return { file };
    }
    return {
      file: new File([blob], webpName(file.name), {
        lastModified: file.lastModified,
        type: "image/webp",
      }),
      from: { bytes: file.size, type: file.type },
    };
  } finally {
    bitmap.close();
  }
}
