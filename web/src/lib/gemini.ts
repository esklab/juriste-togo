import { GoogleGenAI } from "@google/genai";
import { LEGAL_SYSTEM_PROMPT } from "./prompts";

const DEFAULT_EMBEDDING_MODEL = "gemini-embedding-001";
const DEFAULT_EMBEDDING_DIM = 768;
const DEFAULT_CHAT_MODEL = "gemini-2.5-flash";

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.startsWith("votre_")) {
    throw new Error(
      "Clé GEMINI_API_KEY manquante ou non renseignée dans web/.env.local."
    );
  }
  return new GoogleGenAI({ apiKey });
}

export function getGeminiConfig() {
  return {
    embeddingModel: process.env.GEMINI_EMBEDDING_MODEL || DEFAULT_EMBEDDING_MODEL,
    embeddingDim: Number(process.env.GEMINI_EMBEDDING_DIM || DEFAULT_EMBEDDING_DIM),
    chatModel: process.env.GEMINI_CHAT_MODEL || DEFAULT_CHAT_MODEL,
  };
}

/**
 * Normalisation L2 indispensable pour rester cohérent avec le pipeline Python
 * lorsque outputDimensionality < 3072 (Matryoshka Representation Learning).
 */
export function l2Normalize(vector: number[]): number[] {
  const norm = Math.sqrt(vector.reduce((acc, v) => acc + v * v, 0));
  if (norm === 0) return vector;
  return vector.map((v) => v / norm);
}

/**
 * Vectorise une question utilisateur avec taskType="RETRIEVAL_QUERY"
 * (pendant asymétrique de "RETRIEVAL_DOCUMENT" utilisé à l'indexation Python).
 */
export async function embedLegalQuery(query: string): Promise<number[]> {
  const ai = getGeminiClient();
  const { embeddingModel, embeddingDim } = getGeminiConfig();

  const response = await ai.models.embedContent({
    model: embeddingModel,
    contents: query,
    config: {
      taskType: "RETRIEVAL_QUERY",
      outputDimensionality: embeddingDim,
    },
  });

  const values = response.embeddings?.[0]?.values;
  if (!values || values.length !== embeddingDim) {
    throw new Error(
      `Embedding Gemini invalide : attendu ${embeddingDim} dimensions, reçu ${values?.length ?? 0}.`
    );
  }

  return l2Normalize(values);
}

/**
 * Vectorise un lot d'articles juridiques côté serveur Admin avec
 * taskType="RETRIEVAL_DOCUMENT" et la même dimension/normalisation que Python.
 */
export async function embedLegalDocuments(
  texts: string[],
  batchSize = 20
): Promise<number[][]> {
  const ai = getGeminiClient();
  const { embeddingModel, embeddingDim } = getGeminiConfig();
  const allVectors: number[][] = [];

  for (let start = 0; start < texts.length; start += batchSize) {
    const batch = texts.slice(start, start + batchSize);
    const response = await ai.models.embedContent({
      model: embeddingModel,
      contents: batch,
      config: {
        taskType: "RETRIEVAL_DOCUMENT",
        outputDimensionality: embeddingDim,
      },
    });

    const embeddings = response.embeddings ?? [];
    if (embeddings.length !== batch.length) {
      throw new Error(
        `Lot d'embeddings incomplet : attendu ${batch.length}, reçu ${embeddings.length}.`
      );
    }

    for (const emb of embeddings) {
      const vals = emb.values ?? [];
      if (vals.length !== embeddingDim) {
        throw new Error(
          `Dimension d'embedding inattendue : attendu ${embeddingDim}, reçu ${vals.length}.`
        );
      }
      allVectors.push(l2Normalize(vals));
    }
  }

  return allVectors;
}

/**
 * Génère la réponse juridique strictement sourcée avec température basse (0.1)
 * pour maximiser la fidélité aux articles de loi fournis.
 */
export async function generateGroundedLegalAnswer(userPrompt: string): Promise<string> {
  const ai = getGeminiClient();
  const { chatModel } = getGeminiConfig();

  const response = await ai.models.generateContent({
    model: chatModel,
    contents: userPrompt,
    config: {
      systemInstruction: LEGAL_SYSTEM_PROMPT,
      temperature: 0.1,
      topP: 0.85,
    },
  });

  const text = response.text?.trim();
  if (!text) {
    throw new Error("Le modèle Gemini n'a retourné aucun contenu textuel.");
  }
  return text;
}
