import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cachedAdminKey = "";
let adminClient: SupabaseClient | null = null;
let publicClient: SupabaseClient | null = null;

export function getSupabaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    "https://glzgeftmmhzfbrvjdvpq.supabase.co"
  );
}

export function hasSupabaseAdminKey(): boolean {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
  return Boolean(getSupabaseUrl() && key.length > 20);
}

export function hasOpenRouterKey(): boolean {
  const key = process.env.OPENROUTER_API_KEY?.trim() || "";
  return Boolean(key.length > 10);
}

export function getSupabaseAdmin(): SupabaseClient | null {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
  if (!hasSupabaseAdminKey()) return null;
  if (!adminClient || cachedAdminKey !== key) {
    cachedAdminKey = key;
    adminClient = createClient(getSupabaseUrl(), key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return adminClient;
}

export function getSupabasePublic(): SupabaseClient | null {
  const url = getSupabaseUrl();
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || "";
  if (!url || !anon) return null;
  if (!publicClient) {
    publicClient = createClient(url, anon, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return publicClient;
}

/**
 * Protects /api/admin/* endpoints so localhost admin control cannot be
 * accidentally exposed if deployed publicly without ADMIN_ACCESS_TOKEN.
 */
export function isAdminRequestAllowed(req: Request): boolean {
  const configuredToken = process.env.ADMIN_ACCESS_TOKEN?.trim();
  const headerToken =
    req.headers.get("x-admin-token") ||
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");

  if (configuredToken && headerToken === configuredToken) {
    return true;
  }

  const host = (req.headers.get("host") || "").toLowerCase();
  const isLocalHost =
    host.startsWith("localhost:") ||
    host === "localhost" ||
    host.startsWith("127.0.0.1:") ||
    host === "127.0.0.1" ||
    host.startsWith("[::1]:") ||
    host === "::1";

  return isLocalHost;
}
