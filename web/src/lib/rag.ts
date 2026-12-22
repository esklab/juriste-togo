import {
  embedLegalQuery,
  generateGroundedLegalAnswer,
  getGeminiConfig,
} from "./gemini";
import { buildGroundedUserPrompt, validateCitationIntegrity } from "./prompts";
import { getSupabaseServerClient } from "./supabase";
import type {
  AccessMode,
  ChatApiRequest,
  ChatApiResponse,
  CorpusModule,
  DocumentStatus,
  Jurisdiction,
  LegalDomain,
  LegalSourceArticle,
} from "./types";

interface HybridSearchRow {
  chunk_id: string;
  document_id: string;
  jurisdiction: Jurisdiction;
  domain: LegalDomain;
  module: CorpusModule;
  norm_type: string;
  hierarchy_rank: number;
  document_title: string;
  short_title: string;
  reference_number: string | null;
  adoption_date: string | null;
  effective_date: string | null;
  status: DocumentStatus;
  version_label: string;
  access_mode: AccessMode;
  origin_name: string;
  origin_url: string | null;
  source_url: string | null;
  article_number: string;
  article_label: string;
  context_path: string;
  citation: string;
  content: string;
  page_start: number | null;
  page_end: number | null;
  similarity: number;
  fts_rank: number;
  rrf_score: number;
}

const NO_SOURCE_REFUSAL_MESSAGE =
  "Aucune source pertinente dans le corpus Baolex ne permet de répondre avec certitude à cette question.\n\n" +
  "Par rigueur juridique, Baolex refuse d'extrapoler ou d'importer des règles étrangères. Vous pouvez reformuler votre question, élargir les filtres (droit OHADA / droit togolais) ou vérifier si le texte recherché est déjà indexé dans le registre des sources.";

/**
 * Pipeline RAG Baolex v1.0 :
 * 1. Embedding `RETRIEVAL_QUERY` (768 dims normalisées)
 * 2. Recherche hybride Supabase (`pgvector` + FTS français RRF) filtrée sur `is_active = true`
 * 3. Refus encadré pré-LLM si aucune source pertinente (F4)
 * 4. Génération strictement sourcée + contrôle post-génération des citations (Section 10)
 */
export async function runLegalRagPipeline(
  input: ChatApiRequest
): Promise<ChatApiResponse> {
  const startedAt = Date.now();
  const { chatModel, embeddingModel } = getGeminiConfig();

  const jurisdictionFilter =
    input.jurisdictions && input.jurisdictions.length > 0
      ? input.jurisdictions
      : null;
  const domainFilter =
    input.domains && input.domains.length > 0 ? input.domains : null;
  const moduleFilter =
    input.modules && input.modules.length > 0 ? input.modules : null;

  const queryEmbedding = await embedLegalQuery(input.question);
  const vectorLiteral = `[${queryEmbedding.join(",")}]`;

  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase.rpc("hybrid_search_legal_articles", {
    query_text: input.question,
    query_embedding: vectorLiteral,
    match_count: input.matchCount ?? 6,
    min_similarity: 0.35,
    filter_jurisdictions: jurisdictionFilter,
    include_test_fixtures: input.includeTestFixtures ?? false,
    filter_domains: domainFilter,
    filter_modules: moduleFilter,
  });

  if (error) {
    throw new Error(`Erreur lors de la recherche Supabase : ${error.message}`);
  }

  const rows = (data ?? []) as HybridSearchRow[];
  const sources: LegalSourceArticle[] = rows.map((row, idx) => ({
    sourceTag: `S${idx + 1}`,
    chunkId: row.chunk_id,
    documentId: row.document_id,
    jurisdiction: row.jurisdiction,
    domain: row.domain ?? "affaires",
    module: row.module ?? "legislation",
    normType: row.norm_type,
    hierarchyRank: row.hierarchy_rank,
    documentTitle: row.document_title,
    shortTitle: row.short_title,
    referenceNumber: row.reference_number,
    adoptionDate: row.adoption_date,
    effectiveDate: row.effective_date,
    status: row.status ?? "en_attente_verification",
    versionLabel: row.version_label ?? "v1",
    accessMode: row.access_mode ?? "full_text",
    originName: row.origin_name ?? "",
    originUrl: row.origin_url,
    sourceUrl: row.source_url,
    articleNumber: row.article_number,
    articleLabel: row.article_label,
    contextPath: row.context_path,
    citation: row.citation,
    content: row.content,
    pageStart: row.page_start,
    pageEnd: row.page_end,
    similarity: Number(row.similarity ?? 0),
    ftsRank: Number(row.fts_rank ?? 0),
    rrfScore: Number(row.rrf_score ?? 0),
  }));

  if (sources.length === 0) {
    return {
      answer: NO_SOURCE_REFUSAL_MESSAGE,
      grounded: false,
      sources: [],
      citedSourceTags: [],
      meta: {
        chatModel,
        embeddingModel,
        retrievedCount: 0,
        invalidCitationTags: [],
        latencyMs: Date.now() - startedAt,
        jurisdictionFilter,
        domainFilter,
        moduleFilter,
      },
    };
  }

  const groundedPrompt = buildGroundedUserPrompt(
    input.question,
    sources,
    input.history ?? []
  );
  let answer = await generateGroundedLegalAnswer(groundedPrompt);

  const validTags = new Set(sources.map((s) => s.sourceTag));
  const { citedTags, invalidTags } = validateCitationIntegrity(answer, validTags);

  // Vérification automatique post-génération (Section 10) : supprime tout marqueur [S#] non fourni
  if (invalidTags.length > 0) {
    for (const badTag of invalidTags) {
      answer = answer.replaceAll(`[${badTag}]`, "");
    }
    answer +=
      "\n\n*(Note de contrôle automatique Baolex : une référence de citation hors contexte a été retirée par sécurité.)*";
  }

  return {
    answer,
    grounded: citedTags.length > 0,
    sources,
    citedSourceTags: citedTags,
    meta: {
      chatModel,
      embeddingModel,
      retrievedCount: sources.length,
      invalidCitationTags: invalidTags,
      latencyMs: Date.now() - startedAt,
      jurisdictionFilter,
      domainFilter,
      moduleFilter,
    },
  };
}
