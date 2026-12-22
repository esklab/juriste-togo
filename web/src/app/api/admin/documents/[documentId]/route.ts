import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getSupabaseAdminClient } from "@/lib/supabase";

export const runtime = "nodejs";

/**
 * DELETE /api/admin/documents/[documentId]
 * Supprime un texte juridique (et tous ses articles indexés) de la base vectorielle.
 */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;

  const { documentId } = await context.params;
  if (!documentId || documentId.length > 200) {
    return NextResponse.json({ error: "documentId invalide." }, { status: 400 });
  }

  try {
    const supabaseAdmin = getSupabaseAdminClient();
    const { error, count } = await supabaseAdmin
      .from("legal_articles")
      .delete({ count: "exact" })
      .eq("document_id", documentId);

    if (error) {
      return NextResponse.json(
        { error: `Erreur lors de la suppression : ${error.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({
      deletedDocumentId: documentId,
      deletedChunks: count ?? 0,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Erreur interne lors de la suppression du texte.",
      },
      { status: 500 }
    );
  }
}
