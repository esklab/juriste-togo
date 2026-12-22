import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";

export const runtime = "nodejs";

/**
 * GET /api/passages/[chunkId] (F3 & Section 12)
 * Retourne le texte complet d'un passage cité (respecte `is_active` et F14 `link_only`).
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ chunkId: string }> }
) {
  const { chunkId } = await context.params;
  if (!chunkId || chunkId.length > 260) {
    return NextResponse.json({ error: "Identifiant de passage invalide." }, { status: 400 });
  }

  try {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase
      .from("legal_articles")
      .select(
        `chunk_id, document_id, jurisdiction, norm_type, document_title, short_title,
         reference_number, adoption_date, source_url, article_number, article_label,
         context_path, citation, content, page_start, page_end,
         sources_documents!inner (
           domain, module, effective_date, status, version_label,
           access_mode, origin_name, source_url, is_active
         )`
      )
      .eq("chunk_id", chunkId)
      .eq("sources_documents.is_active", true)
      .single();

    if (error || !data) {
      return NextResponse.json(
        { error: "Passage introuvable ou désactivé." },
        { status: 404 }
      );
    }

    const doc = (data.sources_documents ?? {}) as unknown as Record<string, unknown>;
    const isLinkOnly = doc.access_mode === "link_only";

    return NextResponse.json({
      passage: {
        chunkId: data.chunk_id,
        documentId: data.document_id,
        jurisdiction: data.jurisdiction,
        domain: doc.domain ?? "affaires",
        module: doc.module ?? "legislation",
        normType: data.norm_type,
        documentTitle: data.document_title,
        shortTitle: data.short_title,
        referenceNumber: data.reference_number,
        adoptionDate: data.adoption_date,
        effectiveDate: doc.effective_date ?? null,
        status: doc.status ?? "en_attente_verification",
        versionLabel: doc.version_label ?? "v1",
        accessMode: isLinkOnly ? "link_only" : "full_text",
        originName: doc.origin_name ?? "",
        originUrl: doc.source_url ?? data.source_url ?? null,
        articleNumber: data.article_number,
        articleLabel: data.article_label,
        contextPath: data.context_path,
        citation: data.citation,
        content: isLinkOnly ? String(data.content).slice(0, 300) : data.content,
        pageStart: data.page_start,
        pageEnd: data.page_end,
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Erreur lors de la lecture du passage.",
      },
      { status: 500 }
    );
  }
}
