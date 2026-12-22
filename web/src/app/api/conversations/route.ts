import { NextResponse } from "next/server";
import { getSupabaseUserClient, requireAuthUser } from "@/lib/auth-user";

export const runtime = "nodejs";

/**
 * GET /api/conversations (F5)
 * Liste les conversations de l'utilisateur authentifié (isolation RLS native).
 */
export async function GET(request: Request) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  try {
    const db = getSupabaseUserClient(auth.user.accessToken);
    const { data, error } = await db
      .from("conversations")
      .select("id, title, created_at, updated_at")
      .order("updated_at", { ascending: false })
      .limit(50);

    if (error) {
      return NextResponse.json(
        { error: `Impossible de charger l'historique : ${error.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({ conversations: data ?? [] });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Erreur interne lors de la lecture des conversations.",
      },
      { status: 500 }
    );
  }
}
