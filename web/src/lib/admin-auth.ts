import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "./supabase";

export interface AuthenticatedAdmin {
  id: string;
  email: string;
}

export type AdminAuthResult =
  | { ok: true; admin: AuthenticatedAdmin }
  | { ok: false; response: NextResponse };

/**
 * Vérifie côté serveur qu'une requête `/api/admin/*` provient d'un utilisateur
 * authentifié via Supabase Auth possédant `app_metadata.role === "admin"`.
 *
 * SÉCURITÉ SUPABASE : on lit STRICTEMENT `app_metadata` (non modifiable par
 * l'utilisateur), JAMAIS `user_metadata` (modifiable côté client).
 */
export async function requireAdmin(request: Request): Promise<AdminAuthResult> {
  const authHeader = request.headers.get("authorization") ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);

  if (!match?.[1]) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Authentification administrateur requise (jeton Bearer manquant)." },
        { status: 401 }
      ),
    };
  }

  const token = match[1].trim();

  try {
    const supabaseAdmin = getSupabaseAdminClient();
    const { data, error } = await supabaseAdmin.auth.getUser(token);

    if (error || !data.user) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Session invalide ou expirée. Veuillez vous reconnecter." },
          { status: 401 }
        ),
      };
    }

    const appRole = data.user.app_metadata?.role;
    if (appRole !== "admin") {
      return {
        ok: false,
        response: NextResponse.json(
          {
            error:
              "Accès refusé : ce compte ne dispose pas du rôle administrateur (app_metadata.role = 'admin').",
          },
          { status: 403 }
        ),
      };
    }

    return {
      ok: true,
      admin: {
        id: data.user.id,
        email: data.user.email ?? "admin",
      },
    };
  } catch (err) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Erreur de configuration de l'authentification administrateur.",
        },
        { status: 503 }
      ),
    };
  }
}
