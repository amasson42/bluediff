// The sites that the user chose, and the permissions that the browser gave. Both are needed: the browser asks the user for each one.

export interface Saved {
  /** Forges, as patterns such as `https://git.example.com/*`. */
  sites: string[];
  /** Where a forge sends the browser for its files, when that is not allowed yet: forge pattern to file store pattern. */
  stores: Record<string, string>;
}

export async function saved(): Promise<Saved> {
  return chrome.storage.local.get<Saved>({ sites: [], stores: {} } satisfies Saved);
}

/** Without the port: Firefox does not accept one in a pattern. */
export function patternOf(address: string | undefined): string | undefined {
  const url = address ? URL.parse(address) : undefined;
  return url && /^https?:$/.test(url.protocol) ? `${url.protocol}//${url.hostname}/*` : undefined;
}

export const hostOf = (pattern: string) => new URL(pattern.slice(0, -1)).hostname;

export const allowed = (pattern: string) => chrome.permissions.contains({ origins: [pattern] });

export async function activeSites(): Promise<string[]> {
  const { sites } = await saved();
  const given = await Promise.all(sites.map(allowed));
  return sites.filter((_, i) => given[i]);
}
