import {
  isSafeItemImageUrl,
  ITEM_IMAGE_OUTPUT_EDGE,
  ITEM_IMAGE_OUTPUT_QUALITY,
  ITEM_IMAGE_SOURCE_MAX_BYTES
} from '../../shared/itemImage';

export type ItemImageErrorCode = 'type' | 'size' | 'read' | 'decode' | 'process';

export class ItemImageError extends Error {
  constructor(public readonly code: ItemImageErrorCode) {
    super(code);
  }
}

/**
 * Converts an owner-selected photo into a small JPEG data URL. Keeping the
 * stored value tiny makes it safe to include in inventory sync payloads and
 * the POS catalog without adding an upload bucket.
 */
export async function createItemImage(file: File): Promise<string> {
  if (!/^image\/(jpeg|png|webp|gif|avif)$/i.test(file.type)) {
    throw new ItemImageError('type');
  }
  if (file.size > ITEM_IMAGE_SOURCE_MAX_BYTES) {
    throw new ItemImageError('size');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(objectUrl);
    const scale = Math.min(1, ITEM_IMAGE_OUTPUT_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new ItemImageError('process');
    context.drawImage(image, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', ITEM_IMAGE_OUTPUT_QUALITY);
    if (!isSafeItemImageUrl(dataUrl)) throw new ItemImageError('process');
    return dataUrl;
  } catch (error) {
    if (error instanceof ItemImageError) throw error;
    throw new ItemImageError('decode');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new ItemImageError('decode'));
    image.src = src;
  });
}
