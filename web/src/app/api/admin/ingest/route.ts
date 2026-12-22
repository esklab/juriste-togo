import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import { embedLegalDocuments } from "@/lib/gemini";
import { chunkLegalDocument, type RawPageInput } from "@/lib/legal-chunker";
import { getSupabaseAdminClient } from "@/lib/supabase";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 Mo

const metadataSchema = z.object({
  title: z.string().trim().min(3, "L'intitulé officiel du texte est requis.").max(300),
  shortTitle: z.string().trim().max(150).optional(),
  jurisdiction: z.enum(["TOGO", "OHADA", "UEMOA", "CEDEAO"]),
  normType: z.string().trim().min(2).max(120).default("Loi / Code national"),
  hierarchyRank: z.coerce.number().int().min(1).max(5).default(2),
  referenceNumber: z.string().trim().max(120).optional().nullable(),
  adoptionDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format de date attendu : AAAA-MM-JJ")
    .optional()
    .or(z.literal("")),
  sourceUrl: z
    .string()
    .trim()
    .url("URL officielle invalide")
    .optional()
    .or(z.literal("")),
  isTestFixture: z.boolean().default(false),
  dryRun: z.boolean().default(false),
});

async function extractPagesFromUpload(
  file: File | null,
  rawText: string
): Promise<{ pages: RawPageInput[]; sourceFile: string }> {
  if (file && file.size > 0) {
    if (file.size > MAX_FILE_BYTES) {
      throw new Error("Le fichier dépasse la limite autorisée de 15 Mo.");
    }

    const fileName = file.name.toLowerCase();
    if (fileName.endsWith(".txt") || fileName.endsWith(".md")) {
      const text = await file.text();
      return { pages: [{ pageNumber: null, text }], sourceFile: file.name };
    }

    if (fileName.endsWith(".pdf")) {
      const { extractText } = await import("unpdf");
      const arrayBuffer = await file.arrayBuffer();
      const result = await extractText(new Uint8Array(arrayBuffer), {
        mergePages: false,
      });

      const pageTexts = Array.isArray(result.text)
        ? result.text
        : [String(result.text ?? "")];

      return {
        pages: pageTexts.map((text, idx) => ({
          pageNumber: idx + 1,
          text,
        })),
        sourceFile: file.name,
      };
    }

    throw new Error("Format de fichier non supporté. Utilisez .pdf, .txt ou .md.");
  }

  if (rawText.trim().length > 0) {
    return {
      pages: [{ pageNumber: null, text: rawText }],
      sourceFile: "saisie-admin.txt",
    };
  }

  throw new Error("Veuillez importer un fichier (.pdf, .txt, .md) ou coller le texte juridique.");
}

/**
 * POST /api/admin/ingest
 * Reçoit un fichier juridique ou du texte brut via multipart/form-data :
 * - dryRun=true  : retourne l'aperçu des articles détectés sans écriture en base.
 * - dryRun=false : calcule les embeddings Gemini (`RETRIEVAL_DOCUMENT`, 768 dims)
 *                  et exécute un UPSERT idempotent dans `public.legal_articles`.
 */
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;

  try {
    const form = await request.formData();
    const fileEntry = form.get("file");
    const file = fileEntry instanceof File ? fileEntry : null;
    const rawText = String(form.get("rawText") ?? "");

    const parsedMeta = metadataSchema.safeParse({
      title: String(form.get("title") ?? ""),
      shortTitle: String(form.get("shortTitle") ?? "") || undefined,
      jurisdiction: String(form.get("jurisdiction") ?? "TOGO"),
      normType: String(form.get("normType") ?? "Loi / Code national"),
      hierarchyRank: form.get("hierarchyRank") ?? 2,
      referenceNumber: String(form.get("referenceNumber") ?? "") || null,
      adoptionDate: String(form.get("adoptionDate") ?? ""),
      sourceUrl: String(form.get("sourceUrl") ?? ""),
      isTestFixture: String(form.get("isTestFixture") ?? "false") === "true",
      dryRun: String(form.get("dryRun") ?? "false") === "true",
    });

    if (!parsedMeta.success) {
      return NextResponse.json(
        {
          error: "Métadonnées juridiques invalides.",
          details: parsedMeta.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const { pages, sourceFile } = await extractPagesFromUpload(file, rawText);
    const meta = parsedMeta.data;

    const chunked = chunkLegalDocument(pages, {
      title: meta.title,
      shortTitle: meta.shortTitle,
      jurisdiction: meta.jurisdiction,
      normType: meta.normType,
      hierarchyRank: meta.hierarchyRank,
      referenceNumber: meta.referenceNumber,
      adoptionDate: meta.adoptionDate || null,
      sourceFile,
      sourceUrl: meta.sourceUrl || null,
      isTestFixture: meta.isTestFixture,
    });

    if (chunked.chunks.length === 0) {
      return NextResponse.json(
        {
          error:
            chunked.warnings[0] ??
            "Aucun article n'a pu être extrait de ce document.",
          warnings: chunked.warnings,
        },
        { status: 422 }
      );
    }

    // Mode aperçu (dryRun) : permet à l'administrateur de vérifier les articles avant indexation
    if (meta.dryRun) {
      return NextResponse.json({
        mode: "preview",
        documentId: chunked.documentId,
        totalArticles: chunked.totalArticles,
        totalChunks: chunked.chunks.length,
        warnings: chunked.warnings,
        previewChunks: chunked.chunks.slice(0, 15).map((c) => ({
          chunkId: c.chunkId,
          articleLabel: c.articleLabel,
          contextPath: c.contextPath,
          citation: c.citation,
          charCount: c.charCount,
          excerpt: c.content.slice(0, 260) + (c.content.length > 260 ? "…" : ""),
        })),
      });
    }

    // Mode indexation réelle : embeddings Gemini + UPSERT Supabase
    const vectors = await embedLegalDocuments(
      chunked.chunks.map((c) => c.embeddingText)
    );

    const rows = chunked.chunks.map((c, idx) => ({
      chunk_id: c.chunkId,
      document_id: c.documentId,
      jurisdiction: c.jurisdiction,
      norm_type: c.normType,
      hierarchy_rank: c.hierarchyRank,
      document_title: c.documentTitle,
      short_title: c.shortTitle,
      reference_number: c.referenceNumber,
      adoption_date: c.adoptionDate,
      source_file: c.sourceFile,
      source_url: c.sourceUrl,
      is_test_fixture: c.isTestFixture,
      article_number: c.articleNumber,
      article_label: c.articleLabel,
      context_path: c.contextPath,
      structural_context: c.structuralContext,
      citation: c.citation,
      content: c.content,
      embedding_text: c.embeddingText,
      page_start: c.pageStart,
      page_end: c.pageEnd,
      char_count: c.charCount,
      part_index: c.partIndex,
      part_total: c.partTotal,
      embedding: `[${vectors[idx].join(",")}]`,
    }));

    const supabaseAdmin = getSupabaseAdminClient();
    const upsertBatchSize = 50;
    for (let i = 0; i < rows.length; i += upsertBatchSize) {
      const batch = rows.slice(i, i + upsertBatchSize);
      const { error } = await supabaseAdmin
        .from("legal_articles")
        .upsert(batch, { onConflict: "chunk_id" });

      if (error) {
        throw new Error(`Erreur UPSERT Supabase : ${error.message}`);
      }
    }

    return NextResponse.json({
      mode: "indexed",
      documentId: chunked.documentId,
      totalArticles: chunked.totalArticles,
      indexedChunks: rows.length,
      warnings: chunked.warnings,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Erreur interne lors de l'ingestion du texte juridique.",
      },
      { status: 500 }
    );
  }
}
