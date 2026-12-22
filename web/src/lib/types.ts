/**
 * Contrats TypeScript Baolex v1.0 partagés entre les API RAG/Admin et le Frontend.
 */

export type Jurisdiction = "TOGO" | "OHADA" | "UEMOA" | "CEDEAO";
export type LegalDomain = "affaires" | "travail" | "autre";
export type CorpusModule = "legislation" | "jurisprudence";
export type DocumentStatus =
  | "en_vigueur"
  | "modifie"
  | "abroge"
  | "en_attente_verification";
export type AccessMode = "full_text" | "link_only";
export type AcquisitionMode =
  | "manuel"
  | "accord_ecrit"
  | "licence"
  | "domaine_public_officiel";

export const ALL_JURISDICTIONS: readonly Jurisdiction[] = [
  "TOGO",
  "OHADA",
  "UEMOA",
  "CEDEAO",
] as const;

export const ALL_DOMAINS: readonly LegalDomain[] = [
  "affaires",
  "travail",
  "autre",
] as const;

export const ALL_MODULES: readonly CorpusModule[] = [
  "legislation",
  "jurisprudence",
] as const;

export interface LegalSourceArticle {
  /** Étiquette courte utilisée dans le texte généré par l'IA : "S1", "S2", ... */
  sourceTag: string;
  chunkId: string;
  documentId: string;
  jurisdiction: Jurisdiction;
  domain: LegalDomain;
  module: CorpusModule;
  normType: string;
  hierarchyRank: number;
  documentTitle: string;
  shortTitle: string;
  referenceNumber: string | null;
  adoptionDate: string | null;
  effectiveDate: string | null;
  status: DocumentStatus;
  versionLabel: string;
  accessMode: AccessMode;
  originName: string;
  originUrl: string | null;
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
  domains?: LegalDomain[];
  modules?: CorpusModule[];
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
    invalidCitationTags: string[];
    latencyMs: number;
    jurisdictionFilter: Jurisdiction[] | null;
    domainFilter: LegalDomain[] | null;
    moduleFilter: CorpusModule[] | null;
  };
}
