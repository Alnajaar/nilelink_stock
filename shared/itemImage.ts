/**
 * Shared guards for catalog item images.
 *
 * The browser stores a small compressed JPEG as a data URL so an owner can add
 * an item image without a separate upload bucket. Server-side validators use
 * the same allow-list to reject script-bearing or oversized values.
 */
export const ITEM_IMAGE_MAX_URL_LENGTH = 400_000;
export const ITEM_IMAGE_SOURCE_MAX_BYTES = 5 * 1024 * 1024;
export const ITEM_IMAGE_OUTPUT_EDGE = 160;
export const ITEM_IMAGE_OUTPUT_QUALITY = 0.72;

const DATA_IMAGE_PATTERN = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** Accepts only same-origin paths, HTTPS URLs and small raster data URLs. */
export function isSafeItemImageUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > ITEM_IMAGE_MAX_URL_LENGTH) {
    return false;
  }
  if (value.startsWith('/') && !value.startsWith('//')) return true;
  if (/^https:\/\//i.test(value)) return true;
  return DATA_IMAGE_PATTERN.test(value);
}
