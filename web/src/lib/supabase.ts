import { createClient, type SupabaseClient } from "@supabase/supabase-js";

function getSupabasePublicEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key || url.includes("votre-projet") || key.includes("votre_cle")) {
    throw new Error(
      "Configuration Supabase incomplète : vérifiez NEXT_PUBLIC_SUPABASE_URL et NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY dans web/.env.local."
    );
  }
  return { url, key };
}

/**
 * Client Supabase côté serveur en lecture seule (clé publishable + RLS).
 * Utilisé par le pipeline RAG public (`POST /api/chat` et `GET /api/health`).
 */
export function getSupabaseServerClient(): SupabaseClient {
  const { url, key } = getSupabasePublicEnv();
  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

/**
 * Client Supabase SERVEUR privilégié (service_role).
 * Utilisé EXCLUSIVEMENT dans les routes `/api/admin/*` APRÈS vérification `requireAdmin()`.
 * Ne jamais importer dans un composant client ("use client").
 */
export function getSupabaseAdminClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (
    !url ||
    !serviceKey ||
    url.includes("votre-projet") ||
    serviceKey.startsWith("votre_")
  ) {
    throw new Error(
      "Configuration Admin Supabase incomplète : renseignez SUPABASE_SERVICE_ROLE_KEY dans web/.env.local (variable serveur uniquement)."
    );
  }

  return createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
