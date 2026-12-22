import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import { embedLegalDocuments } from "@/lib/gemini";
import {
  chunkLegalDocument,
  slugify,
  type ChunkedArticleDraft,
  type RawPageInput,
} from "@/lib/legal-chunker";
import { getSupabaseAdminClient } from "@/lib/supabase";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 Mo

const dateRegex = /^\d{4}-\d{2}-\d{2}$/;

const ingestSchema = z.object({
  // Métadonnées juridiques du document (`sources_documents`)
  title: z.string().trim().min(3, "L'intitulé officiel du texte est requis.").max(300),
  shortTitle: z.string().trim().max(150).optional(),
  jurisdiction: z.enum(["TOGO", "OHADA", "UEMOA", "CEDEAO"]),
  domain: z.enum(["affaires", "travail", "autre"]).default("affaires"),
  module: z.enum(["legislation", "jurisprudence"]).default("legislation"),
  normType: z.string().trim().min(2).max(120).default("Acte uniforme OHADA"),
  hierarchyRank: z.coerce.number().int().min(1).max(5).default(2),
  referenceNumber: z.string().trim().max(120).optional().nullable(),
  adoptionDate: z
    .string()
    .trim()
    .regex(dateRegex, "Date d'adoption attendue au format AAAA-MM-JJ")
    .optional()
    .or(z.literal("")),
  effectiveDate: z
    .string()
    .trim()
    .regex(dateRegex, "Date d'entrée en vigueur attendue au format AAAA-MM-JJ")
    .optional()
    .or(z.literal("")),
  status: z
    .enum(["en_vigueur", "modifie", "abroge", "en_attente_verification"])
    .default("en_vigueur"),
  versionLabel: z.string().trim().min(1).max(40).default("v1"),
  accessMode: z.enum(["full_text", "link_only"]).default("full_text"),
  isActive: z.boolean().default(true),
  isTestFixture: z.boolean().default(false),
  dryRun: z.boolean().default(false),

  // F15 — Fiche du Registre des sources (OBLIGATOIRE : l'import est bloqué si incomplète)
  originName: z
    .string()
    .trim()
    .min(2, "F15 : l'origine de la source est obligatoire (ex. OHADA, JO Togo)."),
  originUrl: z
    .string()
    .trim()
    .url("F15 : l'URL officielle d'origine est obligatoire (https://...)."),
  collectedAt: z
    .string()
    .trim()
    .regex(dateRegex, "F15 : la date de collecte (AAAA-MM-JJ) est obligatoire."),
  acquisitionMode: z.enum([
    "manuel",
    "accord_ecrit",
    "licence",
    "domaine_public_officiel",
  ]),
  rightsHolder: z
    .string()
    .trim()
    .min(2, "F15 : le titulaire des droits est obligatoire."),
  usageTerms: z
    .string()
    .trim()
    .min(5, "F15 : les conditions d'usage doivent être renseignées."),
  authorizationProof: z
    .string()
    .trim()
    .min(3, "F15 : la preuve ou justification d'autorisation est obligatoire."),
  verifiedBy: z
    .string()
    .trim()
    .min(2, "F15 : le nom du vérificateur est obligatoire."),
  verifiedAt: z
    .string()
    .trim()
    .regex(dateRegex, "F15 : la date de vérification (AAAA-MM-JJ) est obligatoire."),
  registerNotes: z.string().trim().max(1000).optional().or(z.literal("")),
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

  throw new Error(
    "Veuillez importer un fichier (.pdf, .txt, .md) ou saisir le texte / résumé de référence."
  );
}

/**
 * Mode F14 `link_only` : construit une fiche courte de renvoi externe (<= 300 car.)
 * afin qu'AUCUN texte intégral non autorisé ne soit stocké ni exposé.
 */
function buildLinkOnlyPassage(
  meta: z.infer<typeof ingestSchema>,
  rawSummaryText: string,
  sourceFile: string
): { documentId: string; chunk: ChunkedArticleDraft } {
  const shortTitle = (meta.shortTitle || meta.title).trim();
  const documentId = `${meta.jurisdiction.toLowerCase()}__${slugify(
    meta.referenceNumber ? `${shortTitle}-${meta.referenceNumber}` : shortTitle
  )}`;

  const compactSummary = rawSummaryText
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 280);

  const safeNotice =
    compactSummary ||
    `Référence externe uniquement (${meta.title}). Consultez le texte officiel sur la source d'origine.`;

  const articleLabel = meta.referenceNumber
    ? `Réf. ${meta.referenceNumber}`
    : "Notice de référence";
  const citation = `[${meta.jurisdiction}] ${shortTitle}${
    meta.referenceNumber ? ` (${meta.referenceNumber})` : ""
  } — Renvoi externe (${meta.originName})`;

  const embeddingText = [
    `Juridiction : ${meta.jurisdiction}`,
    `Domaine : ${meta.domain}`,
    `Module : ${meta.module}`,
    `Texte : ${meta.title}`,
    `Type de norme : ${meta.normType}`,
    meta.referenceNumber ? `Référence : ${meta.referenceNumber}` : null,
    `Origine : ${meta.originName}`,
    `Mode d'accès : renvoi par lien uniquement`,
    "",
    safeNotice,
  ]
    .filter((v): v is string => v !== null)
    .join("\n");

  return {
    documentId,
    chunk: {
      chunkId: `${documentId}__ref-link-only`,
      documentId,
      jurisdiction: meta.jurisdiction,
      normType: meta.normType,
      hierarchyRank: meta.hierarchyRank,
      documentTitle: meta.title,
      shortTitle,
      referenceNumber: meta.referenceNumber || null,
      adoptionDate: meta.adoptionDate || null,
      sourceFile,
      sourceUrl: meta.originUrl,
      isTestFixture: meta.isTestFixture,
      articleNumber: "ref",
      articleLabel,
      contextPath: `${meta.module === "jurisprudence" ? "Jurisprudence" : "Législation"} — Renvoi externe`,
      structuralContext: {
        livre: null,
        partie: null,
        titre: null,
        sous_titre: null,
        chapitre: null,
        section: null,
        sous_section: null,
        paragraphe: null,
      },
      citation,
      content: safeNotice,
      embeddingText,
      pageStart: null,
      pageEnd: null,
      charCount: safeNotice.length,
      partIndex: 1,
      partTotal: 1,
    },
  };
}

/**
 * POST /api/admin/ingest (Baolex F12, F14, F15, F17)
 * Bloque tout import sans fiche complète du registre des sources (`sources_register`).
 */
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;

  try {
    const form = await request.formData();
    const fileEntry = form.get("file");
    const file = fileEntry instanceof File ? fileEntry : null;
    const rawText = String(form.get("rawText") ?? "");

    const parsed = ingestSchema.safeParse({
      title: String(form.get("title") ?? ""),
      shortTitle: String(form.get("shortTitle") ?? "") || undefined,
      jurisdiction: String(form.get("jurisdiction") ?? "OHADA"),
      domain: String(form.get("domain") ?? "affaires"),
      module: String(form.get("module") ?? "legislation"),
      normType: String(form.get("normType") ?? "Acte uniforme OHADA"),
      hierarchyRank: form.get("hierarchyRank") ?? 1,
      referenceNumber: String(form.get("referenceNumber") ?? "") || null,
      adoptionDate: String(form.get("adoptionDate") ?? ""),
      effectiveDate: String(form.get("effectiveDate") ?? ""),
      status: String(form.get("status") ?? "en_vigueur"),
      versionLabel: String(form.get("versionLabel") ?? "v1"),
      accessMode: String(form.get("accessMode") ?? "full_text"),
      isActive: String(form.get("isActive") ?? "true") === "true",
      isTestFixture: String(form.get("isTestFixture") ?? "false") === "true",
      dryRun: String(form.get("dryRun") ?? "false") === "true",

      originName: String(form.get("originName") ?? ""),
      originUrl: String(form.get("originUrl") ?? ""),
      collectedAt: String(form.get("collectedAt") ?? ""),
      acquisitionMode: String(form.get("acquisitionMode") ?? "manuel"),
      rightsHolder: String(form.get("rightsHolder") ?? ""),
      usageTerms: String(form.get("usageTerms") ?? ""),
      authorizationProof: String(form.get("authorizationProof") ?? ""),
      verifiedBy: String(form.get("verifiedBy") ?? ""),
      verifiedAt: String(form.get("verifiedAt") ?? ""),
      registerNotes: String(form.get("registerNotes") ?? ""),
    });

    if (!parsed.success) {
      const flatErrors = parsed.error.flatten().fieldErrors;
      const firstMsg =
        Object.values(flatErrors).flat()[0] ??
        "Fiche du registre des sources (F15) ou métadonnées incomplètes.";
      return NextResponse.json(
        {
          error: firstMsg,
          details: flatErrors,
        },
        { status: 400 }
      );
    }

    const meta = parsed.data;
    const { pages, sourceFile } = await extractPagesFromUpload(file, rawText);

    let documentId: string;
    let totalArticles: number;
    let chunks: ChunkedArticleDraft[];
    let warnings: string[] = [];

    if (meta.accessMode === "link_only") {
      // F14 : en mode renvoi externe, aucun texte intégral non autorisé n'est découpé ni stocké
      const combinedText = pages.map((p) => p.text).join("\n");
      const linkOnly = buildLinkOnlyPassage(meta, combinedText, sourceFile);
      documentId = linkOnly.documentId;
      totalArticles = 1;
      chunks = [linkOnly.chunk];
      warnings = [
        "Mode F14 (renvoi par lien uniquement) : seule une notice courte (≤ 280 caractères) et le lien d'origine seront stockés ; aucun texte intégral non autorisé ne sera enregistré.",
      ];
    } else {
      const chunked = chunkLegalDocument(pages, {
        title: meta.title,
        shortTitle: meta.shortTitle,
        jurisdiction: meta.jurisdiction,
        normType: meta.normType,
        hierarchyRank: meta.hierarchyRank,
        referenceNumber: meta.referenceNumber,
        adoptionDate: meta.adoptionDate || null,
        sourceFile,
        sourceUrl: meta.originUrl,
        isTestFixture: meta.isTestFixture,
      });
      documentId = chunked.documentId;
      totalArticles = chunked.totalArticles;
      chunks = chunked.chunks;
      warnings = chunked.warnings;
    }

    if (chunks.length === 0) {
      return NextResponse.json(
        {
          error:
            warnings[0] ?? "Aucun article n'a pu être extrait de ce document.",
          warnings,
        },
        { status: 422 }
      );
    }

    if (meta.dryRun) {
      return NextResponse.json({
        mode: "preview",
        documentId,
        accessMode: meta.accessMode,
        totalArticles,
        totalChunks: chunks.length,
        warnings,
        previewChunks: chunks.slice(0, 15).map((c) => ({
          chunkId: c.chunkId,
          articleLabel: c.articleLabel,
          contextPath: c.contextPath,
          citation: c.citation,
          charCount: c.charCount,
          excerpt: c.content.slice(0, 260) + (c.content.length > 260 ? "…" : ""),
        })),
      });
    }

    // 1. Embeddings Gemini (`RETRIEVAL_DOCUMENT`, 768 dims normalisées)
    const vectors = await embedLegalDocuments(chunks.map((c) => c.embeddingText));

    const supabaseAdmin = getSupabaseAdminClient();
    const shortTitle = (meta.shortTitle || meta.title).trim();

    // 2. UPSERT dans `sources_documents`
    const { error: docError } = await supabaseAdmin
      .from("sources_documents")
      .upsert(
        {
          document_id: documentId,
          jurisdiction: meta.jurisdiction,
          domain: meta.domain,
          module: meta.module,
          norm_type: meta.normType,
          hierarchy_rank: meta.hierarchyRank,
          document_title: meta.title,
          short_title: shortTitle,
          reference_number: meta.referenceNumber || null,
          adoption_date: meta.adoptionDate || null,
          effective_date: meta.effectiveDate || null,
          status: meta.status,
          version_label: meta.versionLabel,
          access_mode: meta.accessMode,
          is_active: meta.isActive,
          is_test_fixture: meta.isTestFixture,
          source_file: sourceFile,
          source_url: meta.originUrl,
          origin_name: meta.originName,
        },
        { onConflict: "document_id" }
      );

    if (docError) {
      throw new Error(`Erreur sources_documents : ${docError.message}`);
    }

    // 3. UPSERT obligatoire dans `sources_register` (requis par le trigger DB F15)
    const { error: regError } = await supabaseAdmin
      .from("sources_register")
      .upsert(
        {
          document_id: documentId,
          origin_name: meta.originName,
          origin_url: meta.originUrl,
          collected_at: meta.collectedAt,
          acquisition_mode: meta.acquisitionMode,
          rights_holder: meta.rightsHolder,
          usage_terms: meta.usageTerms,
          authorization_proof: meta.authorizationProof,
          verified_by: meta.verifiedBy,
          verified_at: meta.verifiedAt,
          notes: meta.registerNotes || null,
        },
        { onConflict: "document_id" }
      );

    if (regError) {
      throw new Error(`Erreur sources_register (F15) : ${regError.message}`);
    }

    // 4. Nettoyer les anciens passages de ce document si le mode d'accès ou la version change
    await supabaseAdmin
      .from("legal_articles")
      .delete()
      .eq("document_id", documentId);

    // 5. Insérer les nouveaux passages vectorisés par lots
    const rows = chunks.map((c, idx) => ({
      chunk_id: c.chunkId,
      document_id: documentId,
      jurisdiction: c.jurisdiction,
      norm_type: c.normType,
      hierarchy_rank: c.hierarchyRank,
      document_title: c.documentTitle,
      short_title: c.shortTitle,
      reference_number: c.referenceNumber,
      adoption_date: c.adoptionDate,
      source_file: c.sourceFile,
      source_url: meta.originUrl,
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

    const batchSize = 50;
    for (let i = 0; i < rows.length; i += batchSize) {
      const { error: chunkErr } = await supabaseAdmin
        .from("legal_articles")
        .upsert(rows.slice(i, i + batchSize), { onConflict: "chunk_id" });

      if (chunkErr) {
        throw new Error(`Erreur insertion passages : ${chunkErr.message}`);
      }
    }

    // 6. Journal d'audit administrateur (Section 14)
    await supabaseAdmin.from("audit_logs").insert({
      actor_id: auth.admin.id,
      actor_email: auth.admin.email,
      action: "ingest_document",
      target_type: "source_document",
      target_id: documentId,
      details: {
        title: meta.title,
        jurisdiction: meta.jurisdiction,
        domain: meta.domain,
        module: meta.module,
        status: meta.status,
        accessMode: meta.accessMode,
        isActive: meta.isActive,
        indexedChunks: rows.length,
        originName: meta.originName,
      },
    });

    return NextResponse.json({
      mode: "indexed",
      documentId,
      accessMode: meta.accessMode,
      totalArticles,
      indexedChunks: rows.length,
      warnings,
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
