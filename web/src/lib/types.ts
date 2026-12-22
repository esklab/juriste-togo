/**
 * Contrats TypeScript partagés entre l'API RAG (Étape 4) et l'interface Chat (Étape 5).
 */

export type Jurisdiction = "TOGO" | "OHADA" | "UEMOA" | "CEDEAO";

export const ALL_JURISDICTIONS: readonly Jurisdiction[] = [
  "TOGO",
  "OHADA",
  "UEMOA",
  "CEDEAO",
] as const;

export interface LegalSourceArticle {
  /** Étiquette courte utilisée dans le texte généré par l'IA : "S1", "S2", ... */
  sourceTag: string;
  chunkId: string;
  documentId: string;
  jurisdiction: Jurisdiction;
  normType: string;
  hierarchyRank: number;
  documentTitle: string;
  shortTitle: string;
  referenceNumber: string | null;
  adoptionDate: string | null;
  sourceUrl: string | null;
  articleNumber: string;
  articleLabel: string;
  contextPath: string;
  citation: string;
  content: string;
  pageStart: number | null;
  pageEnd: number | null;
  similarity: number;
  ftsRank: number;
  rrfScore: number;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ChatApiRequest {
  question: string;
  jurisdictions?: Jurisdiction[];
  history?: ChatTurn[];
  matchCount?: number;
  includeTestFixtures?: boolean;
}

export interface ChatApiResponse {
  answer: string;
  grounded: boolean;
  sources: LegalSourceArticle[];
  citedSourceTags: string[];
  meta: {
    chatModel: string;
    embeddingModel: string;
    retrievedCount: number;
    latencyMs: number;
    jurisdictionFilter: Jurisdiction[] | null;
  };
}
