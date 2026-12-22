import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import { getSupabaseAdminClient } from "@/lib/supabase";

export const runtime = "nodejs";

const patchDocumentSchema = z
  .object({
    isActive: z.boolean().optional(),
    status: z
      .enum(["en_vigueur", "modifie", "abroge", "en_attente_verification"])
      .optional(),
    accessMode: z.enum(["full_text", "link_only"]).optional(),
  })
  .refine(
    (v) =>
      v.isActive !== undefined ||
      v.status !== undefined ||
      v.accessMode !== undefined,
    { message: "Au moins un champ (isActive, status ou accessMode) est requis." }
  );

/**
 * PATCH /api/admin/documents/[documentId]
 * F17 : active/désactive un document (ex. module jurisprudence) sans le supprimer,
 * ou met à jour son statut juridique (`en_vigueur` / `modifie` / `abroge`).
 */
export async function PATCH(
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
    const rawBody: unknown = await request.json();
    const parsed = patchDocumentSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Paramètres de mise à jour invalides.",
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const updates: Record<string, unknown> = {};
    if (parsed.data.isActive !== undefined) updates.is_active = parsed.data.isActive;
    if (parsed.data.status !== undefined) updates.status = parsed.data.status;
    if (parsed.data.accessMode !== undefined) {
      updates.access_mode = parsed.data.accessMode;
    }

    const supabaseAdmin = getSupabaseAdminClient();
    const { data, error } = await supabaseAdmin
      .from("sources_documents")
      .update(updates)
      .eq("document_id", documentId)
      .select("document_id, is_active, status, access_mode")
      .single();

    if (error) {
      return NextResponse.json(
        { error: `Impossible de mettre à jour le document : ${error.message}` },
        { status: 500 }
      );
    }

    await supabaseAdmin.from("audit_logs").insert({
      actor_id: auth.admin.id,
      actor_email: auth.admin.email,
      action: "update_document_settings",
      target_type: "source_document",
      target_id: documentId,
      details: updates,
    });

    return NextResponse.json({ updated: data });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Erreur interne lors de la mise à jour du document.",
      },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/admin/documents/[documentId]
 * Retire définitivement le document, sa fiche registre et tous ses passages (ON DELETE CASCADE).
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

    const { count: chunkCount } = await supabaseAdmin
      .from("legal_articles")
      .select("*", { count: "exact", head: true })
      .eq("document_id", documentId);

    const { error } = await supabaseAdmin
      .from("sources_documents")
      .delete()
      .eq("document_id", documentId);

    if (error) {
      return NextResponse.json(
        { error: `Erreur lors de la suppression : ${error.message}` },
        { status: 500 }
      );
    }

    await supabaseAdmin.from("audit_logs").insert({
      actor_id: auth.admin.id,
      actor_email: auth.admin.email,
      action: "delete_document",
      target_type: "source_document",
      target_id: documentId,
      details: { deletedChunks: chunkCount ?? 0 },
    });

    return NextResponse.json({
      deletedDocumentId: documentId,
      deletedChunks: chunkCount ?? 0,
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
