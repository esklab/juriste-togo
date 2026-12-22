"use client";

import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Scale,
} from "lucide-react";
import type { LegalSourceArticle } from "@/lib/types";
import { JurisdictionBadge } from "./JurisdictionBadge";

interface SourcesPanelProps {
  sources: LegalSourceArticle[];
  citedSourceTags: string[];
  activeSourceTag: string | null;
  onSelectSource: (tag: string) => void;
}

export function SourcesPanel({
  sources,
  citedSourceTags,
  activeSourceTag,
  onSelectSource,
}: SourcesPanelProps) {
  const [expandedTags, setExpandedTags] = useState<Record<string, boolean>>({});
  const [copiedTag, setCopiedTag] = useState<string | null>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Ouvre et fait défiler automatiquement vers la source cliquée dans le chat ([S1], [S2]...)
  useEffect(() => {
    if (!activeSourceTag) return;
    setExpandedTags((prev) => ({ ...prev, [activeSourceTag]: true }));
    const node = cardRefs.current[activeSourceTag];
    if (node) {
      node.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [activeSourceTag]);

  const citedSet = new Set(citedSourceTags);

  const toggleExpand = (tag: string) => {
    setExpandedTags((prev) => ({ ...prev, [tag]: !prev[tag] }));
    onSelectSource(tag);
  };

  const handleCopyCitation = async (source: LegalSourceArticle) => {
    try {
      await navigator.clipboard.writeText(
        `${source.citation}\n\n${source.content}`
      );
      setCopiedTag(source.sourceTag);
      setTimeout(() => setCopiedTag(null), 2000);
    } catch {
      // Ignore si le presse-papiers n'est pas disponible
    }
  };

  return (
    <aside className="flex h-full flex-col border-l border-slate-200 bg-slate-50/80">
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3.5">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-emerald-700" />
          <h2 className="text-sm font-semibold text-slate-900">
            Sources &amp; Articles de loi
          </h2>
        </div>
        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
          {sources.length} extrait{sources.length > 1 ? "s" : ""}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        {sources.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white/70 p-6 text-center">
            <Scale className="h-8 w-8 text-slate-400" />
            <p className="mt-3 text-sm font-medium text-slate-700">
              Aucune source affichée pour le moment
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
              Posez une question juridique pour consulter ici les articles exacts
              du droit togolais, OHADA, UEMOA ou CEDEAO utilisés pour fonder la
              réponse.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {sources.map((src) => {
              const isActive = activeSourceTag === src.sourceTag;
              const isCited = citedSet.has(src.sourceTag);
              const isExpanded =
                expandedTags[src.sourceTag] ?? (isCited && sources.length <= 4);
              const similarityPct = Math.max(
                0,
                Math.min(100, Math.round(src.similarity * 100))
              );

              return (
                <div
                  key={src.chunkId}
                  ref={(el) => {
                    cardRefs.current[src.sourceTag] = el;
                  }}
                  className={`rounded-xl border bg-white transition-all ${
                    isActive
                      ? "border-emerald-500 shadow-md ring-2 ring-emerald-500/20"
                      : "border-slate-200 hover:border-slate-300"
                  }`}
                >
                  <div className="p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="inline-flex h-6 min-w-7 items-center justify-center rounded-md bg-slate-900 px-1.5 text-xs font-bold text-white">
                          {src.sourceTag}
                        </span>
                        <JurisdictionBadge jurisdiction={src.jurisdiction} compact />
                        {isCited ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                            <CheckCircle2 className="h-3 w-3" />
                            Cité
                          </span>
                        ) : (
                          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">
                            Contexte
                          </span>
                        )}
                      </div>
                      <span
                        className="text-[11px] font-medium text-slate-500"
                        title="Score de similarité sémantique cosinus"
                      >
                        Pertinence {similarityPct}%
                      </span>
                    </div>

                    <h3 className="mt-2.5 text-xs font-semibold leading-snug text-slate-900">
                      {src.shortTitle} — {src.articleLabel}
                    </h3>

                    {src.contextPath && (
                      <p className="mt-1 text-[11px] leading-snug text-slate-500">
                        {src.contextPath}
                      </p>
                    )}

                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                      <span>{src.normType}</span>
                      {src.referenceNumber && <span>Réf. {src.referenceNumber}</span>}
                      {src.pageStart && (
                        <span>
                          p.{" "}
                          {src.pageEnd && src.pageEnd !== src.pageStart
                            ? `${src.pageStart}-${src.pageEnd}`
                            : src.pageStart}
                        </span>
                      )}
                    </div>

                    <div className="mt-3 rounded-lg border border-slate-100 bg-slate-50 p-2.5 text-xs leading-relaxed text-slate-700">
                      <p className={isExpanded ? "whitespace-pre-line" : "line-clamp-4 whitespace-pre-line"}>
                        {src.content}
                      </p>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => toggleExpand(src.sourceTag)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800"
                      >
                        {isExpanded ? (
                          <>
                            <ChevronUp className="h-3.5 w-3.5" />
                            Réduire
                          </>
                        ) : (
                          <>
                            <ChevronDown className="h-3.5 w-3.5" />
                            Lire l&apos;article complet
                          </>
                        )}
                      </button>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleCopyCitation(src)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                        >
                          {copiedTag === src.sourceTag ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-600" />
                              Copié
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              Copier
                            </>
                          )}
                        </button>

                        {src.sourceUrl && (
                          <a
                            href={src.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          >
                            Source
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
