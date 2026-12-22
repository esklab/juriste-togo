"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileSearch,
  FileText,
  Loader2,
  Lock,
  Scale,
  ShieldCheck,
} from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import type { LegalSourceArticle } from "@/lib/types";
import { SourcesPanel } from "./SourcesPanel";

type DocType = "contrat_travail" | "lettre_licenciement" | "statuts_societe";

interface VerifyResponse {
  documentType: DocType;
  fileName: string;
  retained: boolean;
  grounded: boolean;
  summary: string;
  riskyClauses: Array<{
    severity: "high" | "medium" | "low";
    clauseExcerpt: string;
    issue: string;
    legalBasis: string;
    sourceTag: string;
  }>;
  missingPoints: Array<{
    item: string;
    explanation: string;
    legalBasis: string;
    sourceTag: string;
  }>;
  sources: LegalSourceArticle[];
  citedSourceTags: string[];
  disclaimer: string;
  meta: { latencyMs: number; estimatedCostFcfa: number };
}

const SEVERITY_STYLE = {
  high: "border-red-200 bg-red-50 text-red-900",
  medium: "border-amber-200 bg-amber-50 text-amber-900",
  low: "border-slate-200 bg-slate-50 text-slate-800",
};

export function DocumentVerifier() {
  const [docType, setDocType] = useState<DocType>("contrat_travail");
  const [inputMode, setInputMode] = useState<"file" | "text">("file");
  const [file, setFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState("");
  const [accessToken, setAccessToken] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerifyResponse | null>(null);
  const [activeSourceTag, setActiveSourceTag] = useState<string | null>(null);

  useEffect(() => {
    try {
      const supabase = getSupabaseBrowserClient();
      supabase.auth.getSession().then(({ data }) => {
        setAccessToken(data.session?.access_token ?? null);
      });
    } catch {
      // Ignore si variables absentes
    }
  }, []);

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    setResult(null);

    try {
      const formData = new FormData();
      formData.append("documentType", docType);
      if (inputMode === "file" && file) {
        formData.append("file", file);
      } else {
        formData.append("rawText", rawText);
      }

      const headers: Record<string, string> = {};
      if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

      const res = await fetch("/api/verify-document", {
        method: "POST",
        headers,
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Erreur lors de la vérification.");
      }

      const audit = data as VerifyResponse;
      setResult(audit);
      setActiveSourceTag(audit.citedSourceTags[0] ?? audit.sources[0]?.sourceTag ?? null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Impossible d'analyser ce document."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-100">
      <header className="border-b border-slate-200 bg-white px-4 py-3.5 sm:px-6">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-800 text-white">
              <Scale className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-slate-900 sm:text-base">
                Baolex — Vérification simple de documents (F16)
              </h1>
              <p className="text-[11px] text-slate-500">
                Contrat de travail · Lettre de licenciement · Statuts de société OHADA
              </p>
            </div>
          </div>

          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Retour au Chat
          </Link>
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[1fr_410px]">
        <div className="space-y-6">
          {/* Garantie de confidentialité F16 */}
          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
            <p>
              <strong>Traitement strictement éphémère (F16)</strong> : votre
              document (.pdf, .docx ou texte) est analysé en mémoire uniquement,
              n&apos;est <strong>jamais conservé</strong> au-delà de cette page et
              ne sert jamais à entraîner un modèle IA.
            </p>
          </div>

          {/* Formulaire d'envoi */}
          <form
            onSubmit={handleAnalyze}
            className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
          >
            <h2 className="text-sm font-semibold text-slate-900">
              1. Choisissez le type d&apos;acte à contrôler
            </h2>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {[
                { id: "contrat_travail", label: "Contrat de travail (Togo)" },
                { id: "lettre_licenciement", label: "Lettre de licenciement" },
                { id: "statuts_societe", label: "Statuts de société (OHADA)" },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDocType(opt.id as DocType)}
                  className={`rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors ${
                    docType === opt.id
                      ? "border-emerald-600 bg-emerald-50 text-emerald-900"
                      : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="mt-5 flex gap-2 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setInputMode("file")}
                className={`flex-1 rounded-lg py-2 text-xs font-semibold ${
                  inputMode === "file"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600"
                }`}
              >
                Importer un fichier (PDF / Word .docx)
              </button>
              <button
                type="button"
                onClick={() => setInputMode("text")}
                className={`flex-1 rounded-lg py-2 text-xs font-semibold ${
                  inputMode === "text"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600"
                }`}
              >
                Coller le texte
              </button>
            </div>

            <div className="mt-4">
              {inputMode === "file" ? (
                <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-7 text-center hover:border-emerald-500">
                  <FileText className="h-7 w-7 text-slate-400" />
                  <span className="mt-2 text-xs font-semibold text-slate-700">
                    {file ? file.name : "Cliquez pour sélectionner un PDF ou Word (.docx)"}
                  </span>
                  <span className="mt-1 text-[11px] text-slate-500">
                    .pdf, .docx ou .txt · 10 Mo maximum
                  </span>
                  <input
                    type="file"
                    accept=".pdf,.docx,.txt,.md"
                    className="hidden"
                    onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  />
                </label>
              ) : (
                <textarea
                  rows={7}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder="Collez ici les clauses du contrat de travail, de la lettre de licenciement ou des statuts…"
                  className="w-full rounded-xl border border-slate-300 p-3 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              )}
            </div>

            <button
              type="submit"
              disabled={loading || (inputMode === "file" ? !file : rawText.trim().length < 40)}
              className="mt-5 inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FileSearch className="h-4 w-4" />
              )}
              Lancer la vérification sourcée
            </button>
          </form>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p>{error}</p>
                {error.includes("Quota") && (
                  <Link href="/tarifs" className="mt-1 inline-block font-semibold underline">
                    Découvrir les plans Baolex →
                  </Link>
                )}
              </div>
            </div>
          )}

          {/* Résultats de l'audit F16 */}
          {result && (
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Rapport de vérification · {result.fileName}
                </span>
                <span className="text-[11px] text-slate-400">
                  Document non conservé · {(result.meta.latencyMs / 1000).toFixed(1)} s
                </span>
              </div>

              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Synthèse
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
                  {result.summary}
                </p>
              </div>

              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-red-700">
                  Clauses à risque identifiées ({result.riskyClauses.length})
                </h3>
                {result.riskyClauses.length === 0 ? (
                  <p className="mt-2 flex items-center gap-1.5 text-xs text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" />
                    Aucune clause manifestement contraire signalée au regard des
                    passages indexés.
                  </p>
                ) : (
                  <div className="mt-2.5 space-y-2.5">
                    {result.riskyClauses.map((clause, idx) => (
                      <div
                        key={idx}
                        className={`rounded-xl border p-3.5 text-xs ${
                          SEVERITY_STYLE[clause.severity]
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 font-bold">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            {clause.clauseExcerpt || "Clause signalée"}
                          </span>
                          {clause.sourceTag && (
                            <button
                              type="button"
                              onClick={() => setActiveSourceTag(clause.sourceTag)}
                              className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-bold text-white"
                            >
                              {clause.sourceTag}
                            </button>
                          )}
                        </div>
                        <p className="mt-1.5 leading-relaxed">{clause.issue}</p>
                        <p className="mt-1.5 text-[11px] font-semibold opacity-90">
                          Fondement : {clause.legalBasis}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-amber-800">
                  Points manquants ou à compléter ({result.missingPoints.length})
                </h3>
                {result.missingPoints.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500">
                    Aucun point obligatoire manquant signalé sur la base du corpus.
                  </p>
                ) : (
                  <div className="mt-2.5 space-y-2">
                    {result.missingPoints.map((pt, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 text-xs text-amber-950"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold">{pt.item}</span>
                          {pt.sourceTag && (
                            <button
                              type="button"
                              onClick={() => setActiveSourceTag(pt.sourceTag)}
                              className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-bold text-white"
                            >
                              {pt.sourceTag}
                            </button>
                          )}
                        </div>
                        <p className="mt-1 leading-relaxed">{pt.explanation}</p>
                        <p className="mt-1 text-[11px] font-semibold">
                          Référence : {pt.legalBasis}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <p className="border-t border-slate-100 pt-3 text-[11px] text-slate-500">
                {result.disclaimer}
              </p>
            </section>
          )}
        </div>

        {/* Panneau des articles cités */}
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden lg:h-[calc(100vh-120px)] lg:sticky lg:top-6">
          <SourcesPanel
            sources={result?.sources ?? []}
            citedSourceTags={result?.citedSourceTags ?? []}
            activeSourceTag={activeSourceTag}
            onSelectSource={setActiveSourceTag}
          />
        </div>
      </div>
    </div>
  );
}
