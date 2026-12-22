import { embedLegalQuery, getGeminiConfig } from "./gemini";
import {
  generateGroundedAnswerWithUsage,
  resolveChatModel,
  streamGroundedAnswer,
  type LlmTokenUsage,
} from "./llm/provider";
import { buildGroundedUserPrompt, validateCitationIntegrity } from "./prompts";
import { getSupabaseAdminClient, getSupabaseServerClient } from "./supabase";
import { getSupabaseUserClient, type AuthenticatedUser } from "./auth-user";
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

export const NO_SOURCE_REFUSAL_MESSAGE =
  "Aucune source pertinente dans le corpus Baolex ne permet de répondre avec certitude à cette question.\n\n" +
  "Par rigueur juridique, Baolex refuse d'extrapoler ou d'importer des règles étrangères. Vous pouvez reformuler votre question, élargir les filtres (droit OHADA / droit togolais) ou consulter directement la recherche dans les textes.";

/**
 * Étape 1 & 2 du pipeline RAG : vectorisation de la question + recherche hybride Supabase.
 */
export async function retrieveLegalSources(
  input: ChatApiRequest
): Promise<LegalSourceArticle[]> {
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
  return rows.map((row, idx) => ({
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
}

/**
 * Enregistre la conversation (F5) pour un utilisateur connecté et journalise
 * l'usage + coût IA (Section 6 & 11) sans jamais bloquer la réponse en cas d'erreur de log.
 */
export async function persistChatTurnAndUsage(params: {
  user: AuthenticatedUser | null;
  conversationId?: string;
  question: string;
  answer: string;
  grounded: boolean;
  sources: LegalSourceArticle[];
  citedSourceTags: string[];
  usage: LlmTokenUsage;
  latencyMs: number;
}): Promise<{ conversationId: string | null; messageId: string | null }> {
  let activeConversationId: string | null = params.conversationId ?? null;
  let assistantMessageId: string | null = null;

  // 1. Historique F5 pour les utilisateurs authentifiés (via RLS `auth.uid() = user_id`)
  if (params.user) {
    try {
      const userDb = getSupabaseUserClient(params.user.accessToken);

      if (!activeConversationId) {
        const autoTitle =
          params.question.trim().slice(0, 72) +
          (params.question.trim().length > 72 ? "…" : "");
        const { data: conv } = await userDb
          .from("conversations")
          .insert({
            user_id: params.user.id,
            title: autoTitle,
          })
          .select("id")
          .single();

        if (conv?.id) activeConversationId = conv.id;
      } else {
        await userDb
          .from("conversations")
          .update({ updated_at: new Date().toISOString() })
          .eq("id", activeConversationId);
      }

      if (activeConversationId) {
        await userDb.from("messages").insert({
          conversation_id: activeConversationId,
          user_id: params.user.id,
          role: "user",
          content: params.question,
        });

        const { data: assistantMsg } = await userDb
          .from("messages")
          .insert({
            conversation_id: activeConversationId,
            user_id: params.user.id,
            role: "assistant",
            content: params.answer,
            grounded: params.grounded,
            model_used: params.usage.model,
            prompt_tokens: params.usage.promptTokens,
            output_tokens: params.usage.outputTokens,
            estimated_cost_fcfa: params.usage.estimatedCostFcfa,
            latency_ms: params.latencyMs,
          })
          .select("id")
          .single();

        if (assistantMsg?.id) {
          assistantMessageId = assistantMsg.id;
          if (params.sources.length > 0) {
            const citedSet = new Set(params.citedSourceTags);
            await userDb.from("citations").insert(
              params.sources.map((src) => ({
                message_id: assistantMsg.id,
                user_id: params.user!.id,
                chunk_id: src.chunkId,
                source_tag: src.sourceTag,
                was_cited: citedSet.has(src.sourceTag),
                similarity: src.similarity,
              }))
            );
          }
        }
      }
    } catch {
      // L'échec de persistance d'historique ne doit jamais faire échouer une réponse juridique
    }
  }

  // 2. Journalisation globale de l'usage et du coût IA (via service_role si configuré)
  try {
    const adminDb = getSupabaseAdminClient();
    await adminDb.from("usage_logs").insert({
      user_id: params.user?.id ?? null,
      model_used: params.usage.model,
      prompt_tokens: params.usage.promptTokens,
      output_tokens: params.usage.outputTokens,
      estimated_cost_fcfa: params.usage.estimatedCostFcfa,
      latency_ms: params.latencyMs,
      grounded: params.grounded,
    });
  } catch {
    // Ignore si SUPABASE_SERVICE_ROLE_KEY n'est pas configurée en local
  }

  return {
    conversationId: activeConversationId,
    messageId: assistantMessageId,
  };
}

/**
 * Mode JSON classique (`stream: false`) — utilisé par le harnais d'évaluation Section 16.
 */
export async function runLegalRagPipeline(
  input: ChatApiRequest,
  user: AuthenticatedUser | null = null
): Promise<ChatApiResponse> {
  const startedAt = Date.now();
  const { embeddingModel } = getGeminiConfig();
  const chatModel = resolveChatModel("standard");

  const sources = await retrieveLegalSources(input);

  if (sources.length === 0) {
    const latencyMs = Date.now() - startedAt;
    const zeroUsage: LlmTokenUsage = {
      promptTokens: 0,
      outputTokens: 0,
      estimatedCostFcfa: 0,
      model: chatModel,
    };
    const persisted = await persistChatTurnAndUsage({
      user,
      conversationId: input.conversationId,
      question: input.question,
      answer: NO_SOURCE_REFUSAL_MESSAGE,
      grounded: false,
      sources: [],
      citedSourceTags: [],
      usage: zeroUsage,
      latencyMs,
    });

    return {
      answer: NO_SOURCE_REFUSAL_MESSAGE,
      grounded: false,
      sources: [],
      citedSourceTags: [],
      conversationId: persisted.conversationId,
      messageId: persisted.messageId,
      meta: {
        chatModel,
        embeddingModel,
        retrievedCount: 0,
        invalidCitationTags: [],
        promptTokens: 0,
        outputTokens: 0,
        estimatedCostFcfa: 0,
        latencyMs,
        jurisdictionFilter: input.jurisdictions?.length ? input.jurisdictions : null,
        domainFilter: input.domains?.length ? input.domains : null,
        moduleFilter: input.modules?.length ? input.modules : null,
      },
    };
  }

  const groundedPrompt = buildGroundedUserPrompt(
    input.question,
    sources,
    input.history ?? []
  );
  const generated = await generateGroundedAnswerWithUsage(groundedPrompt, "standard");

  const validTags = new Set(sources.map((s) => s.sourceTag));
  const { citedTags, invalidTags } = validateCitationIntegrity(
    generated.fullText,
    validTags
  );

  let answer = generated.fullText;
  if (invalidTags.length > 0) {
    for (const badTag of invalidTags) {
      answer = answer.replaceAll(`[${badTag}]`, "");
    }
    answer +=
      "\n\n*(Note de contrôle automatique Baolex : une référence hors contexte a été retirée par sécurité.)*";
  }

  const latencyMs = Date.now() - startedAt;
  const grounded = citedTags.length > 0;
  const persisted = await persistChatTurnAndUsage({
    user,
    conversationId: input.conversationId,
    question: input.question,
    answer,
    grounded,
    sources,
    citedSourceTags: citedTags,
    usage: generated.usage,
    latencyMs,
  });

  return {
    answer,
    grounded,
    sources,
    citedSourceTags: citedTags,
    conversationId: persisted.conversationId,
    messageId: persisted.messageId,
    meta: {
      chatModel: generated.usage.model,
      embeddingModel,
      retrievedCount: sources.length,
      invalidCitationTags: invalidTags,
      promptTokens: generated.usage.promptTokens,
      outputTokens: generated.usage.outputTokens,
      estimatedCostFcfa: generated.usage.estimatedCostFcfa,
      latencyMs,
      jurisdictionFilter: input.jurisdictions?.length ? input.jurisdictions : null,
      domainFilter: input.domains?.length ? input.domains : null,
      moduleFilter: input.modules?.length ? input.modules : null,
    },
  };
}

/**
 * Mode Streaming temps réel (F2) : envoie immédiatement les sources, puis chaque delta de texte,
 * puis l'événement final vérifié + persisté.
 */
export function createLegalRagStream(
  input: ChatApiRequest,
  user: AuthenticatedUser | null
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
      };

      const startedAt = Date.now();
      const { embeddingModel } = getGeminiConfig();
      const chatModel = resolveChatModel("standard");

      try {
        const sources = await retrieveLegalSources(input);

        // Envoi immédiat des sources pour afficher le panneau latéral avant même la fin de génération
        send({ type: "sources", sources });

        if (sources.length === 0) {
          send({ type: "delta", text: NO_SOURCE_REFUSAL_MESSAGE });
          const latencyMs = Date.now() - startedAt;
          const persisted = await persistChatTurnAndUsage({
            user,
            conversationId: input.conversationId,
            question: input.question,
            answer: NO_SOURCE_REFUSAL_MESSAGE,
            grounded: false,
            sources: [],
            citedSourceTags: [],
            usage: {
              promptTokens: 0,
              outputTokens: 0,
              estimatedCostFcfa: 0,
              model: chatModel,
            },
            latencyMs,
          });

          send({
            type: "done",
            answer: NO_SOURCE_REFUSAL_MESSAGE,
            grounded: false,
            citedSourceTags: [],
            conversationId: persisted.conversationId,
            messageId: persisted.messageId,
            meta: {
              chatModel,
              embeddingModel,
              retrievedCount: 0,
              invalidCitationTags: [],
              promptTokens: 0,
              outputTokens: 0,
              estimatedCostFcfa: 0,
              latencyMs,
            },
          });
          controller.close();
          return;
        }

        const groundedPrompt = buildGroundedUserPrompt(
          input.question,
          sources,
          input.history ?? []
        );

        const streamed = await streamGroundedAnswer(
          groundedPrompt,
          (delta) => send({ type: "delta", text: delta }),
          "standard"
        );

        const validTags = new Set(sources.map((s) => s.sourceTag));
        const { citedTags, invalidTags } = validateCitationIntegrity(
          streamed.fullText,
          validTags
        );

        let finalAnswer = streamed.fullText;
        if (invalidTags.length > 0) {
          for (const badTag of invalidTags) {
            finalAnswer = finalAnswer.replaceAll(`[${badTag}]`, "");
          }
          finalAnswer +=
            "\n\n*(Note de contrôle automatique Baolex : une référence hors contexte a été retirée par sécurité.)*";
        }

        const latencyMs = Date.now() - startedAt;
        const grounded = citedTags.length > 0;

        const persisted = await persistChatTurnAndUsage({
          user,
          conversationId: input.conversationId,
          question: input.question,
          answer: finalAnswer,
          grounded,
          sources,
          citedSourceTags: citedTags,
          usage: streamed.usage,
          latencyMs,
        });

        send({
          type: "done",
          answer: finalAnswer,
          grounded,
          citedSourceTags: citedTags,
          conversationId: persisted.conversationId,
          messageId: persisted.messageId,
          meta: {
            chatModel: streamed.usage.model,
            embeddingModel,
            retrievedCount: sources.length,
            invalidCitationTags: invalidTags,
            promptTokens: streamed.usage.promptTokens,
            outputTokens: streamed.usage.outputTokens,
            estimatedCostFcfa: streamed.usage.estimatedCostFcfa,
            latencyMs,
          },
        });
      } catch (err) {
        send({
          type: "error",
          error:
            err instanceof Error
              ? err.message
              : "Erreur interne lors de la génération Baolex.",
        });
      } finally {
        controller.close();
      }
    },
  });
}
