import { GoogleGenAI } from "@google/genai";
import { LEGAL_SYSTEM_PROMPT } from "@/lib/prompts";

export type ModelTier = "standard" | "advanced";

export interface LlmTokenUsage {
  promptTokens: number;
  outputTokens: number;
  estimatedCostFcfa: number;
  model: string;
}

export interface StreamAnswerResult {
  fullText: string;
  usage: LlmTokenUsage;
}

const DEFAULT_STANDARD_MODEL = "gemini-2.5-flash";
const DEFAULT_ADVANCED_MODEL = "gemini-2.5-pro";

// Taux de conversion indicatif (1 USD ≈ 610 FCFA) et grilles tarifaires par million de tokens
const USD_TO_FCFA = 610;
const MODEL_PRICING_USD_PER_MILLION: Record<
  string,
  { input: number; output: number }
> = {
  "gemini-2.5-flash": { input: 0.3, output: 2.5 },
  "gemini-2.5-flash-lite": { input: 0.1, output: 0.4 },
  "gemini-2.5-pro": { input: 1.25, output: 10.0 },
};

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.startsWith("votre_")) {
    throw new Error(
      "Clé GEMINI_API_KEY manquante ou non renseignée dans web/.env.local."
    );
  }
  return new GoogleGenAI({ apiKey });
}

export function resolveChatModel(tier: ModelTier = "standard"): string {
  if (tier === "advanced") {
    return process.env.GEMINI_ADVANCED_MODEL || DEFAULT_ADVANCED_MODEL;
  }
  return process.env.GEMINI_CHAT_MODEL || DEFAULT_STANDARD_MODEL;
}

/**
 * Estime le coût IA réel d'une requête en FCFA (Section 2 : objectif < 30 FCFA/question).
 */
export function estimateCostFcfa(
  promptTokens: number,
  outputTokens: number,
  model: string
): number {
  const pricing =
    MODEL_PRICING_USD_PER_MILLION[model] ??
    MODEL_PRICING_USD_PER_MILLION["gemini-2.5-flash"];

  const costUsd =
    (promptTokens / 1_000_000) * pricing.input +
    (outputTokens / 1_000_000) * pricing.output;

  return Number((costUsd * USD_TO_FCFA).toFixed(4));
}

/**
 * Couche d'abstraction LLM (Section 6 & 8) : génération complète (non-streamée,
 * utile pour les tests automatiques d'évaluation Section 16).
 */
export async function generateGroundedAnswerWithUsage(
  userPrompt: string,
  tier: ModelTier = "standard"
): Promise<StreamAnswerResult> {
  const ai = getGeminiClient();
  const model = resolveChatModel(tier);

  const response = await ai.models.generateContent({
    model,
    contents: userPrompt,
    config: {
      systemInstruction: LEGAL_SYSTEM_PROMPT,
      temperature: 0.1,
      topP: 0.85,
    },
  });

  const fullText = response.text?.trim();
  if (!fullText) {
    throw new Error("Le modèle IA n'a retourné aucun contenu textuel.");
  }

  const promptTokens = response.usageMetadata?.promptTokenCount ?? 0;
  const outputTokens = response.usageMetadata?.candidatesTokenCount ?? 0;

  return {
    fullText,
    usage: {
      promptTokens,
      outputTokens,
      estimatedCostFcfa: estimateCostFcfa(promptTokens, outputTokens, model),
      model,
    },
  };
}

/**
 * Génération en flux temps réel (F2 : affichage progressif dès < 2 secondes).
 * Appelle `onDelta` à chaque morceau généré et retourne le texte complet + usage final.
 */
export async function streamGroundedAnswer(
  userPrompt: string,
  onDelta: (chunkText: string) => void,
  tier: ModelTier = "standard"
): Promise<StreamAnswerResult> {
  const ai = getGeminiClient();
  const model = resolveChatModel(tier);

  const stream = await ai.models.generateContentStream({
    model,
    contents: userPrompt,
    config: {
      systemInstruction: LEGAL_SYSTEM_PROMPT,
      temperature: 0.1,
      topP: 0.85,
    },
  });

  let fullText = "";
  let promptTokens = 0;
  let outputTokens = 0;

  for await (const chunk of stream) {
    const delta = chunk.text ?? "";
    if (delta) {
      fullText += delta;
      onDelta(delta);
    }
    if (chunk.usageMetadata) {
      promptTokens =
        chunk.usageMetadata.promptTokenCount ?? promptTokens;
      outputTokens =
        chunk.usageMetadata.candidatesTokenCount ?? outputTokens;
    }
  }

  return {
    fullText: fullText.trim(),
    usage: {
      promptTokens,
      outputTokens,
      estimatedCostFcfa: estimateCostFcfa(promptTokens, outputTokens, model),
      model,
    },
  };
}
