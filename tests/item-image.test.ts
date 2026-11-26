import assert from 'node:assert/strict';
import test from 'node:test';
import { isSafeItemImageUrl, ITEM_IMAGE_MAX_URL_LENGTH } from '../shared/itemImage';

test('item image URLs allow same-origin paths, HTTPS and compressed raster data URLs', () => {
  assert.equal(isSafeItemImageUrl('/item-images/citrus.svg'), true);
  assert.equal(isSafeItemImageUrl('https://example.com/milk.jpg'), true);
  assert.equal(isSafeItemImageUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg=='), true);
  assert.equal(isSafeItemImageUrl('data:image/webp;base64,UklGRiQAAABJRU5ErkJggg=='), true);
});

test('item image URLs reject script-bearing and oversized values', () => {
  assert.equal(isSafeItemImageUrl('javascript:alert(1)'), false);
  assert.equal(isSafeItemImageUrl('//example.com/item.png'), false);
  assert.equal(isSafeItemImageUrl('http://example.com/item.png'), false);
  assert.equal(isSafeItemImageUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), false);
  assert.equal(isSafeItemImageUrl('data:text/html;base64,PGh0bWw+'), false);
  assert.equal(isSafeItemImageUrl(`/item-images/${'a'.repeat(ITEM_IMAGE_MAX_URL_LENGTH)}`), false);
  assert.equal(isSafeItemImageUrl(undefined), false);
});
