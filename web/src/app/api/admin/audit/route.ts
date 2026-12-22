import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getSupabaseAdminClient } from "@/lib/supabase";

export const runtime = "nodejs";

/**
 * GET /api/admin/audit
 * Retourne les 25 dernières actions du journal d'audit administrateur (Section 14).
 */
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;

  try {
    const supabaseAdmin = getSupabaseAdminClient();
    const { data, error } = await supabaseAdmin
      .from("audit_logs")
      .select("id, actor_email, action, target_type, target_id, details, created_at")
      .order("created_at", { ascending: false })
      .limit(25);

    if (error) {
      return NextResponse.json(
        { error: `Impossible de lire le journal d'audit : ${error.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({ logs: data ?? [] });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Erreur interne lors de la lecture du journal d'audit.",
      },
      { status: 500 }
    );
  }
}
