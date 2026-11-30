/**
 * Resolves a Roblox 3D asset hash to its t0..t7.rbxcdn.com CDN URL,
 * matching the XOR-mod-8 resolver in Roblox's Thumbnails3d.js.
 * Already-absolute URLs and relative app paths (e.g. /api/roblox-cdn?url=...)
 * are preserved verbatim.
 */
export function resolveRobloxCdnUrl(hashOrUrl: string): string {
  const trimmed = hashOrUrl.trim();
  if (
    !trimmed ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("blob:") ||
    trimmed.startsWith("data:")
  ) {
    return trimmed;
  }

  let hash = 31;
  for (let i = 0; i < trimmed.length; i++) {
    hash ^= trimmed.charCodeAt(i);
  }
  return `https://t${hash % 8}.rbxcdn.com/${trimmed}`;
}

/**
 * Routes Roblox CDN URLs/hashes through the local CORS proxy endpoint.
 */
export function resolveProxyCdnUrl(hashOrUrl: string): string {
  const resolved = resolveRobloxCdnUrl(hashOrUrl);
  if (
    !resolved ||
    resolved.startsWith("/") ||
    resolved.startsWith("blob:") ||
    resolved.startsWith("data:")
  ) {
    return resolved;
  }
  return `/api/roblox-cdn?url=${encodeURIComponent(resolved)}`;
}
