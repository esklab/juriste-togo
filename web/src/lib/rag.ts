import {
  embedLegalQuery,
  generateGroundedLegalAnswer,
  getGeminiConfig,
} from "./gemini";
import { buildGroundedUserPrompt, extractCitedSourceTags } from "./prompts";
import { getSupabaseServerClient } from "./supabase";
import type {
  ChatApiRequest,
  ChatApiResponse,
  Jurisdiction,
  LegalSourceArticle,
} from "./types";

interface HybridSearchRow {
  chunk_id: string;
  document_id: string;
  jurisdiction: Jurisdiction;
  norm_type: string;
  hierarchy_rank: number;
  document_title: string;
  short_title: string;
  reference_number: string | null;
  adoption_date: string | null;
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
  "Les textes juridiques togolais et communautaires (OHADA, UEMOA, CEDEAO) actuellement indexés dans la base ne contiennent aucune disposition suffisamment pertinente pour répondre avec certitude à cette question.\n\n" +
  "Par prudence juridique, je préfère ne pas extrapoler ni m'appuyer sur un droit étranger. Vérifiez les filtres de juridiction sélectionnés ou enrichissez le corpus dans `data/raw/` avec le Code, la loi togolaise ou l'Acte uniforme concerné.";

/**
 * Exécute le pipeline RAG complet :
 * 1. Embedding de la question (`RETRIEVAL_QUERY`, 768 dims normalisées)
 * 2. Recherche hybride Supabase (`pgvector` + FTS français via RRF)
 * 3. Garde-fou zéro-source (court-circuit avant LLM si aucun article trouvé)
 * 4. Génération strictement ancrée avec citations [S1], [S2], ...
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

  // 1. Vectorisation de la question utilisateur
  const queryEmbedding = await embedLegalQuery(input.question);
  const vectorLiteral = `[${queryEmbedding.join(",")}]`;

  // 2. Recherche hybride dans Supabase (pgvector + plein texte français RRF)
  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase.rpc("hybrid_search_legal_articles", {
    query_text: input.question,
    query_embedding: vectorLiteral,
    match_count: input.matchCount ?? 6,
    min_similarity: 0.35,
    filter_jurisdictions: jurisdictionFilter,
    include_test_fixtures: input.includeTestFixtures ?? false,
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
    normType: row.norm_type,
    hierarchyRank: row.hierarchy_rank,
    documentTitle: row.document_title,
    shortTitle: row.short_title,
    referenceNumber: row.reference_number,
    adoptionDate: row.adoption_date,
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

  // 3. Garde-fou anti-hallucination pré-LLM : si aucun article n'est retrouvé,
  // on refuse immédiatement sans solliciter le LLM sur sa mémoire interne.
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
        latencyMs: Date.now() - startedAt,
        jurisdictionFilter,
      },
    };
  }

  // 4. Construction du prompt ancré et génération Gemini
  const groundedPrompt = buildGroundedUserPrompt(
    input.question,
    sources,
    input.history ?? []
  );
  const answer = await generateGroundedLegalAnswer(groundedPrompt);

  const validTags = new Set(sources.map((s) => s.sourceTag));
  const citedSourceTags = extractCitedSourceTags(answer, validTags);

  return {
    answer,
    grounded: citedSourceTags.length > 0,
    sources,
    citedSourceTags,
    meta: {
      chatModel,
      embeddingModel,
      retrievedCount: sources.length,
      latencyMs: Date.now() - startedAt,
      jurisdictionFilter,
    },
  };
}
