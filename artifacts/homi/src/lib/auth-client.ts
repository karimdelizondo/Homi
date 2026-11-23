type CachedClient = { publishableKey: string; client: unknown };
type HomiAuthClientRegistry = typeof globalThis & {
  __homiAuthClients?: Map<string, CachedClient>;
};

/**
 * Keep one Supabase client per project in this browser realm, including across
 * Vite Fast Refresh. Multiple clients sharing Supabase's local storage can
 * race token refreshes.
 */
export function getOrCreateAuthClient<T>(
  projectUrl: string,
  publishableKey: string,
  create: () => T,
): T {
  const scope = globalThis as HomiAuthClientRegistry;
  const clients = scope.__homiAuthClients ??= new Map<string, CachedClient>();
  const cached = clients.get(projectUrl);
  if (cached?.publishableKey === publishableKey) return cached.client as T;

  const client = create();
  clients.set(projectUrl, { publishableKey, client });
  return client;
}
