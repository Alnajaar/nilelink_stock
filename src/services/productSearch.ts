import type { StockItem } from '../types/stock';
import { normalizeProductSearchText } from '../../shared/productSearchText';

export { normalizeProductSearchText };

export interface ProductSearchResult<T extends ProductSearchItem = ProductSearchItem> {
  item: T;
  score: number;
}

export interface ProductSearchItem {
  id: string;
  name: string;
  category?: string;
  nameEn?: string;
  nameAr?: string;
  sku?: string;
  barcode?: string;
  barcodes?: string[];
  brand?: string;
  archived?: boolean;
}

interface IndexedProduct<T extends ProductSearchItem> {
  item: T;
  fields: string[];
  searchable: string;
  barcodes: string[];
}

const TRIGRAM_SIZE = 3;

function trigrams(value: string): string[] {
  const unique = new Set<string>();
  for (let index = 0; index <= value.length - TRIGRAM_SIZE; index++) {
    unique.add(value.slice(index, index + TRIGRAM_SIZE));
  }
  return [...unique];
}

function productFields(item: ProductSearchItem): string[] {
  return [
    item.name,
    item.nameEn || '',
    item.nameAr || '',
    item.sku || '',
    item.barcode || '',
    ...(item.barcodes || []),
    item.category || '',
    item.brand || ''
  ].map(normalizeProductSearchText).filter(Boolean);
}

export class ProductSearchIndex<T extends ProductSearchItem = StockItem> {
  private products = new Map<string, IndexedProduct<T>>();
  private trigrams = new Map<string, Set<string>>();
  private exactCodes = new Map<string, Set<string>>();

  constructor(items: readonly T[] = []) {
    this.replace(items);
  }

  replace(items: readonly T[]): void {
    this.products.clear();
    this.trigrams.clear();
    this.exactCodes.clear();
    for (const item of items) this.add(item);
  }

  add(item: T): void {
    this.remove(item.id);
    if (item.archived) return;
    const fields = productFields(item);
    const entry: IndexedProduct<T> = {
      item,
      fields,
      searchable: fields.join(' '),
      barcodes: [item.barcode || '', ...(item.barcodes || [])]
        .map(normalizeProductSearchText).filter(Boolean)
    };
    this.products.set(item.id, entry);
    for (const gram of trigrams(entry.searchable)) {
      const ids = this.trigrams.get(gram) || new Set<string>();
      ids.add(item.id);
      this.trigrams.set(gram, ids);
    }
    for (const code of [item.id, item.sku || '', ...entry.barcodes].map(normalizeProductSearchText).filter(Boolean)) {
      const ids = this.exactCodes.get(code) || new Set<string>();
      ids.add(item.id);
      this.exactCodes.set(code, ids);
    }
  }

  remove(itemId: string): void {
    const existing = this.products.get(itemId);
    if (!existing) return;
    this.products.delete(itemId);
    for (const gram of trigrams(existing.searchable)) {
      const ids = this.trigrams.get(gram);
      ids?.delete(itemId);
      if (ids?.size === 0) this.trigrams.delete(gram);
    }
    for (const code of [existing.item.id, existing.item.sku || '', ...existing.barcodes].map(normalizeProductSearchText).filter(Boolean)) {
      const ids = this.exactCodes.get(code);
      ids?.delete(itemId);
      if (ids?.size === 0) this.exactCodes.delete(code);
    }
  }

  /** O(1) lookup for scanned SKUs, barcodes and product ids. */
  lookupCode(code: string): T | null {
    const normalized = normalizeProductSearchText(code);
    if (!normalized) return null;
    const ids = this.exactCodes.get(normalized);
    if (!ids) return null;
    for (const itemId of ids) {
      const entry = this.products.get(itemId);
      if (entry) return entry.item;
    }
    return null;
  }

  search(query: string, limit = 50, accept?: (item: T) => boolean): ProductSearchResult<T>[] {
    const normalized = normalizeProductSearchText(query);
    const safeLimit = Math.max(0, Math.min(500, Math.floor(limit)));
    if (!safeLimit) return [];
    if (!normalized) {
      const emptyResults: ProductSearchResult<T>[] = [];
      for (const entry of this.products.values()) {
        if (accept && !accept(entry.item)) continue;
        emptyResults.push({ item: entry.item, score: 4 });
        if (emptyResults.length >= safeLimit) break;
      }
      return emptyResults;
    }

    const exactIds = this.exactCodes.get(normalized);
    const candidates = normalized.length < TRIGRAM_SIZE
      ? [...this.products.values()]
      : this.candidateProducts(normalized);
    const results: ProductSearchResult<T>[] = [];
    for (const entry of candidates) {
      if (accept && !accept(entry.item)) continue;
      if (!entry.searchable.includes(normalized)) continue;
      const score = exactIds?.has(entry.item.id) ? 0
        : entry.fields[0] === normalized ? 1
          : entry.fields[0].startsWith(normalized) ? 2
            : 3;
      results.push({ item: entry.item, score });
    }
    return results.sort((left, right) => left.score - right.score || left.item.name.localeCompare(right.item.name))
      .slice(0, safeLimit);
  }

  private candidateProducts(query: string): IndexedProduct<T>[] {
    const postings = trigrams(query)
      .map(gram => this.trigrams.get(gram))
      .filter((ids): ids is Set<string> => ids !== undefined)
      .sort((left, right) => left.size - right.size);
    if (postings.length !== trigrams(query).length || postings.length === 0) return [];
    const smallest = postings[0];
    const matches: IndexedProduct<T>[] = [];
    for (const itemId of smallest) {
      if (postings.every(ids => ids.has(itemId))) {
        const entry = this.products.get(itemId);
        if (entry) matches.push(entry);
      }
    }
    return matches;
  }
}
