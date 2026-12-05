export function cacheSuccessfulLoad<K, V>(
  cache: Map<K, Promise<V | null>>,
  key: K,
  load: () => Promise<V | null>
): Promise<V | null> {
  const cached = cache.get(key);
  if (cached) return cached;

  const pending = Promise.resolve().then(load);
  const entry = pending.then(
    (value) => {
      if (value === null && cache.get(key) === entry) cache.delete(key);
      return value;
    },
    (error: unknown) => {
      if (cache.get(key) === entry) cache.delete(key);
      throw error;
    }
  );
  cache.set(key, entry);
  return entry;
}
