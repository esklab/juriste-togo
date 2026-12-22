import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getSupabaseAdminClient } from "@/lib/supabase";

export const runtime = "nodejs";

/**
 * GET /api/admin/documents
 * Retourne l'inventaire des textes juridiques actuellement indexés dans Supabase.
 * Protégé par vérification stricte `app_metadata.role === "admin"`.
 */
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;

  try {
    const supabaseAdmin = getSupabaseAdminClient();
    const { data, error } = await supabaseAdmin.rpc("list_indexed_documents");

    if (error) {
      return NextResponse.json(
        { error: `Impossible de lister les documents : ${error.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({
      adminEmail: auth.admin.email,
      documents: data ?? [],
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Erreur interne lors de la lecture du corpus.",
      },
      { status: 500 }
    );
  }
}
