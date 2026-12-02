import { FileSummaryCache } from '../src/storage/file-summary-cache.js';

test('summary eviction respects recency, byte budget and per-profile paths', () => {
    const cache = new FileSummaryCache(2, 256);
    const stat = { size: 2, mtimeMs: 1, ctimeMs: 2, dev: 1, ino: 3 };
    cache.set('/one/book', stat, 'one');
    cache.set('/two/book', stat, 'two');
    expect(cache.get('/one/book', stat)).toBe('one');
    cache.set('/three/book', stat, 'three');
    expect(cache.get('/two/book', stat)).toBeUndefined();
    expect(cache.get('/one/book', { ...stat, ctimeMs: 4 })).toBeUndefined();
    cache.set('/three/book', stat, 'x'.repeat(300));
    expect(cache.get('/three/book', stat)).toBeUndefined();
});
