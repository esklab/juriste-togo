import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: string;
  accessToken: string;
}

/**
 * Crée un client Supabase authentifié avec le JWT de l'utilisateur courant,
 * de sorte que les politiques RLS (`auth.uid() = user_id`) s'appliquent nativement.
 */
export function getSupabaseUserClient(accessToken: string): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) {
    throw new Error("Configuration Supabase publique manquante.");
  }

  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

/**
 * Extrait l'utilisateur connecté s'il fournit un en-tête `Authorization: Bearer <jwt>`.
 * Retourne `null` pour un visiteur anonyme sans lever d'erreur.
 */
export async function getOptionalAuthUser(
  request: Request
): Promise<AuthenticatedUser | null> {
  const authHeader = request.headers.get("authorization") ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match?.[1]) return null;

  const accessToken = match[1].trim();
  try {
    const supabase = getSupabaseUserClient(accessToken);
    const { data, error } = await supabase.auth.getUser(accessToken);
    if (error || !data.user) return null;

    return {
      id: data.user.id,
      email: data.user.email ?? "",
      role: String(data.user.app_metadata?.role ?? "user"),
      accessToken,
    };
  } catch {
    return null;
  }
}

export async function requireAuthUser(
  request: Request
): Promise<
  | { ok: true; user: AuthenticatedUser }
  | { ok: false; response: NextResponse }
> {
  const user = await getOptionalAuthUser(request);
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Connexion requise pour accéder à cette ressource." },
        { status: 401 }
      ),
    };
  }
  return { ok: true, user };
}
