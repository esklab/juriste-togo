import { NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseUserClient, requireAuthUser } from "@/lib/auth-user";
import type { LegalSourceArticle } from "@/lib/types";

export const runtime = "nodejs";

const renameSchema = z.object({
  title: z.string().trim().min(1, "Le titre ne peut pas être vide.").max(120),
});

/**
 * GET /api/conversations/[id] (F5)
 * Charge une conversation, ses messages et ses citations associées pour reprise.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const db = getSupabaseUserClient(auth.user.accessToken);

  const { data: conversation, error: convErr } = await db
    .from("conversations")
    .select("id, title, created_at, updated_at")
    .eq("id", id)
    .single();

  if (convErr || !conversation) {
    return NextResponse.json(
      { error: "Conversation introuvable." },
      { status: 404 }
    );
  }

  const { data: messages, error: msgErr } = await db
    .from("messages")
    .select("id, role, content, grounded, latency_ms, estimated_cost_fcfa, created_at")
    .eq("conversation_id", id)
    .order("created_at", { ascending: true });

  if (msgErr) {
    return NextResponse.json(
      { error: `Impossible de lire les messages : ${msgErr.message}` },
      { status: 500 }
    );
  }

  const messageIds = (messages ?? [])
    .filter((m) => m.role === "assistant")
    .map((m) => m.id);

  const citationsByMessage = new Map<string, LegalSourceArticle[]>();
  const citedTagsByMessage = new Map<string, string[]>();

  if (messageIds.length > 0) {
    const { data: citRows } = await db
      .from("citations")
      .select(
        `message_id, source_tag, was_cited, similarity, chunk_id,
         legal_articles (
           chunk_id, document_id, jurisdiction, norm_type, hierarchy_rank,
           document_title, short_title, reference_number, adoption_date,
           source_url, article_number, article_label, context_path, citation,
           content, page_start, page_end,
           sources_documents (
             domain, module, effective_date, status, version_label,
             access_mode, origin_name, source_url
           )
         )`
      )
      .in("message_id", messageIds)
      .order("source_tag", { ascending: true });

    for (const row of (citRows ?? []) as unknown as Array<Record<string, unknown>>) {
      const msgId = String(row.message_id);
      const art = row.legal_articles as Record<string, unknown> | null;
      if (!art) continue;
      const doc = (art.sources_documents ?? {}) as Record<string, unknown>;
      const accessMode = (doc.access_mode === "link_only" ? "link_only" : "full_text") as
        | "full_text"
        | "link_only";
      const rawContent = String(art.content ?? "");

      const source: LegalSourceArticle = {
        sourceTag: String(row.source_tag),
        chunkId: String(art.chunk_id),
        documentId: String(art.document_id),
        jurisdiction: String(art.jurisdiction) as LegalSourceArticle["jurisdiction"],
        domain: (doc.domain ?? "affaires") as LegalSourceArticle["domain"],
        module: (doc.module ?? "legislation") as LegalSourceArticle["module"],
        normType: String(art.norm_type ?? ""),
        hierarchyRank: Number(art.hierarchy_rank ?? 2),
        documentTitle: String(art.document_title ?? ""),
        shortTitle: String(art.short_title ?? ""),
        referenceNumber: (art.reference_number as string | null) ?? null,
        adoptionDate: (art.adoption_date as string | null) ?? null,
        effectiveDate: (doc.effective_date as string | null) ?? null,
        status: (doc.status ?? "en_attente_verification") as LegalSourceArticle["status"],
        versionLabel: String(doc.version_label ?? "v1"),
        accessMode,
        originName: String(doc.origin_name ?? ""),
        originUrl: (doc.source_url as string | null) ?? null,
        sourceUrl: (art.source_url as string | null) ?? (doc.source_url as string | null) ?? null,
        articleNumber: String(art.article_number ?? ""),
        articleLabel: String(art.article_label ?? ""),
        contextPath: String(art.context_path ?? ""),
        citation: String(art.citation ?? ""),
        content: accessMode === "link_only" ? rawContent.slice(0, 300) : rawContent,
        pageStart: (art.page_start as number | null) ?? null,
        pageEnd: (art.page_end as number | null) ?? null,
        similarity: Number(row.similarity ?? 0),
        ftsRank: 0,
        rrfScore: 0,
      };

      const list = citationsByMessage.get(msgId) ?? [];
      list.push(source);
      citationsByMessage.set(msgId, list);

      if (row.was_cited) {
        const tags = citedTagsByMessage.get(msgId) ?? [];
        tags.push(source.sourceTag);
        citedTagsByMessage.set(msgId, tags);
      }
    }
  }

  return NextResponse.json({
    conversation,
    messages: (messages ?? []).map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      grounded: m.grounded ?? undefined,
      latencyMs: m.latency_ms ?? undefined,
      estimatedCostFcfa: Number(m.estimated_cost_fcfa ?? 0),
      sources: citationsByMessage.get(m.id) ?? [],
      citedSourceTags: citedTagsByMessage.get(m.id) ?? [],
    })),
  });
}

/**
 * PATCH /api/conversations/[id] — Renommer une conversation (F5)
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const rawBody: unknown = await request.json();
  const parsed = renameSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Titre invalide." },
      { status: 400 }
    );
  }

  const db = getSupabaseUserClient(auth.user.accessToken);
  const { data, error } = await db
    .from("conversations")
    .update({ title: parsed.data.title })
    .eq("id", id)
    .select("id, title, updated_at")
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: "Impossible de renommer cette conversation." },
      { status: 404 }
    );
  }

  return NextResponse.json({ conversation: data });
}

/**
 * DELETE /api/conversations/[id] — Supprimer une conversation (F5)
 */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const db = getSupabaseUserClient(auth.user.accessToken);

  const { error } = await db.from("conversations").delete().eq("id", id);
  if (error) {
    return NextResponse.json(
      { error: `Échec de la suppression : ${error.message}` },
      { status: 500 }
    );
  }

  return NextResponse.json({ deletedId: id });
}
