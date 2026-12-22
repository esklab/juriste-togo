"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  BookOpen,
  ExternalLink,
  Link2,
  Loader2,
  MessageSquare,
  Scale,
  Search,
} from "lucide-react";
import {
  ALL_JURISDICTIONS,
  type DirectSearchPassage,
  type Jurisdiction,
  type LegalDomain,
} from "@/lib/types";
import { JurisdictionBadge } from "./JurisdictionBadge";

export function DirectCorpusSearch() {
  const [query, setQuery] = useState("");
  const [articleNumber, setArticleNumber] = useState("");
  const [domain, setDomain] = useState<LegalDomain | "">("");
  const [jurisdiction, setJurisdiction] = useState<Jurisdiction | "">("");
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [passages, setPassages] = useState<DirectSearchPassage[]>([]);

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setLoading(true);
    setError(null);
    setSearched(true);

    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (articleNumber.trim()) params.set("article", articleNumber.trim());
      if (domain) params.set("domain", domain);
      if (jurisdiction) params.set("jurisdiction", jurisdiction);

      const res = await fetch(`/api/search?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erreur de recherche.");
      setPassages(data.passages ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur de recherche.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100">
      <header className="border-b border-slate-200 bg-white px-4 py-3.5 sm:px-6">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-800 text-white">
              <Scale className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-slate-900 sm:text-base">
                Baolex — Recherche directe dans les textes (F6)
              </h1>
              <p className="text-[11px] text-slate-500">
                Consultez les articles par mot-clé ou numéro, sans passer par l&apos;IA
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

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
        <form
          onSubmit={handleSearch}
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700">
                Mots-clés juridiques
              </label>
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ex. : période d'essai, RCCM, SARL, licenciement…"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Numéro d&apos;article
              </label>
              <input
                type="text"
                value={articleNumber}
                onChange={(e) => setArticleNumber(e.target.value)}
                placeholder="Ex. : 1er, 42, 3 bis"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Domaine
              </label>
              <select
                value={domain}
                onChange={(e) => setDomain(e.target.value as LegalDomain | "")}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              >
                <option value="">Tous les domaines</option>
                <option value="affaires">Affaires (OHADA)</option>
                <option value="travail">Droit du travail (Togo)</option>
                <option value="autre">Autre</option>
              </select>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-slate-500">Juridiction :</span>
              <button
                type="button"
                onClick={() => setJurisdiction("")}
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                  jurisdiction === ""
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                Toutes
              </button>
              {ALL_JURISDICTIONS.map((j) => (
                <button
                  key={j}
                  type="button"
                  onClick={() => setJurisdiction(j)}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                    jurisdiction === j
                      ? "bg-emerald-700 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {j}
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:bg-slate-300"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Search className="h-4 w-4" />
              )}
              Rechercher dans le corpus
            </button>
          </div>
        </form>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
            {error}
          </div>
        )}

        {searched && !loading && (
          <div className="space-y-3">
            <p className="text-xs font-medium text-slate-600">
              {passages.length} passage{passages.length > 1 ? "s" : ""} trouvé
              {passages.length > 1 ? "s" : ""} dans les documents actifs.
            </p>

            {passages.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                <BookOpen className="mx-auto h-8 w-8 text-slate-400" />
                <p className="mt-2 text-sm font-medium text-slate-700">
                  Aucun article correspondant trouvé
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Essayez un autre mot-clé, vérifiez le numéro d&apos;article ou
                  élargissez les filtres.
                </p>
              </div>
            ) : (
              passages.map((p) => (
                <article
                  key={p.chunk_id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <JurisdictionBadge jurisdiction={p.jurisdiction} compact />
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                        {p.article_label}
                      </span>
                      <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                        {p.status}
                      </span>
                    </div>

                    <Link
                      href={`/?q=${encodeURIComponent(
                        `Explique-moi ${p.article_label} de ${p.short_title}`
                      )}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50"
                    >
                      <MessageSquare className="h-3 w-3" />
                      Expliquer avec Baolex
                    </Link>
                  </div>

                  <h2 className="mt-2.5 text-sm font-semibold text-slate-900">
                    {p.document_title}
                  </h2>
                  {p.context_path && (
                    <p className="mt-0.5 text-xs text-slate-500">
                      {p.context_path}
                    </p>
                  )}

                  {p.access_mode === "link_only" ? (
                    <div className="mt-3 rounded-xl border border-sky-200 bg-sky-50/70 p-3 text-xs text-sky-950">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <Link2 className="h-3.5 w-3.5" />
                        Renvoi externe uniquement (F14)
                      </div>
                      <p className="mt-1">{p.content}</p>
                      {p.origin_url && (
                        <a
                          href={p.origin_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-2 inline-flex items-center gap-1 font-semibold text-sky-900 underline"
                        >
                          Consulter sur {p.origin_name || "la source officielle"}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  ) : (
                    <p className="mt-3 whitespace-pre-line rounded-xl bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-700">
                      {p.content}
                    </p>
                  )}
                </article>
              ))
            )}
          </div>
        )}
      </main>
    </div>
  );
}
