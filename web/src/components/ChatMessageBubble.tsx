"use client";

import type { ReactNode } from "react";
import { AlertTriangle, BookMarked, ShieldCheck, User } from "lucide-react";
import type { LegalSourceArticle } from "@/lib/types";

export interface UiChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  grounded?: boolean;
  sources?: LegalSourceArticle[];
  citedSourceTags?: string[];
  latencyMs?: number;
}

interface ChatMessageBubbleProps {
  message: UiChatMessage;
  isSelectedForSources: boolean;
  onSelectMessage: () => void;
  onClickSourceTag: (tag: string) => void;
}

/**
 * Rendu sécurisé (sans dangerouslySetInnerHTML) qui transforme :
 * - les balises [S1], [S2]... en boutons de citation cliquables ;
 * - le gras **texte** en <strong>.
 */
function renderInlineTokens(
  line: string,
  validTags: Set<string>,
  onClickSourceTag: (tag: string) => void
): ReactNode[] {
  const tokenRegex = /(\*\*[^*]+\*\*|\[S\d+\])/g;
  const parts = line.split(tokenRegex);

  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }

    const sourceMatch = part.match(/^\[(S\d+)\]$/);
    if (sourceMatch && validTags.has(sourceMatch[1])) {
      const tag = sourceMatch[1];
      return (
        <button
          key={idx}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClickSourceTag(tag);
          }}
          className="mx-0.5 inline-flex -translate-y-0.5 items-center rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-bold text-emerald-900 transition-colors hover:bg-emerald-600 hover:text-white"
          title={`Afficher la source officielle ${tag}`}
        >
          {tag}
        </button>
      );
    }

    return <span key={idx}>{part}</span>;
  });
}

export function ChatMessageBubble({
  message,
  isSelectedForSources,
  onSelectMessage,
  onClickSourceTag,
}: ChatMessageBubbleProps) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="flex max-w-2xl items-start gap-2.5">
          <div className="rounded-2xl rounded-tr-sm bg-slate-900 px-4 py-3 text-sm leading-relaxed text-white shadow-sm">
            <p className="whitespace-pre-line">{message.content}</p>
          </div>
          <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-700">
            <User className="h-4 w-4" />
          </div>
        </div>
      </div>
    );
  }

  const sources = message.sources ?? [];
  const validTags = new Set(sources.map((s) => s.sourceTag));
  const citedTags = message.citedSourceTags ?? [];
  const paragraphs = message.content.split(/\n{2,}/);

  return (
    <div
      onClick={onSelectMessage}
      className={`cursor-pointer rounded-2xl border bg-white p-5 transition-all ${
        isSelectedForSources
          ? "border-emerald-300 shadow-sm ring-1 ring-emerald-200"
          : "border-slate-200 hover:border-slate-300"
      }`}
    >
      {/* En-tête de traçabilité anti-hallucination */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        {message.grounded ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">
            <ShieldCheck className="h-3.5 w-3.5" />
            Réponse strictement sourcée ({citedTags.length} référence
            {citedTags.length > 1 ? "s" : ""} citée{citedTags.length > 1 ? "s" : ""})
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900">
            <AlertTriangle className="h-3.5 w-3.5" />
            Non couvert par le corpus indexé
          </span>
        )}

        <div className="flex items-center gap-2 text-[11px] text-slate-400">
          {sources.length > 0 && (
            <span className="inline-flex items-center gap-1 text-slate-600">
              <BookMarked className="h-3.5 w-3.5 text-emerald-700" />
              {sources.length} article{sources.length > 1 ? "s" : ""} dans le panneau
            </span>
          )}
          {typeof message.latencyMs === "number" && (
            <span>{(message.latencyMs / 1000).toFixed(1)} s</span>
          )}
        </div>
      </div>

      {/* Corps structuré de la réponse */}
      <div className="space-y-3 text-sm leading-relaxed text-slate-700">
        {paragraphs.map((para, pIdx) => {
          const lines = para.split("\n");
          const isList = lines.every((l) => /^[-•*]\s+/.test(l.trim()));

          if (isList) {
            return (
              <ul key={pIdx} className="list-disc space-y-1.5 pl-5">
                {lines.map((line, lIdx) => (
                  <li key={lIdx}>
                    {renderInlineTokens(
                      line.trim().replace(/^[-•*]\s+/, ""),
                      validTags,
                      onClickSourceTag
                    )}
                  </li>
                ))}
              </ul>
            );
          }

          return (
            <p key={pIdx} className="whitespace-pre-line">
              {renderInlineTokens(para, validTags, onClickSourceTag)}
            </p>
          );
        })}
      </div>

      {/* Barre rapide des citations en bas du message */}
      {citedTags.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3">
          <span className="text-[11px] font-medium text-slate-500">
            Articles cités :
          </span>
          {citedTags.map((tag) => {
            const src = sources.find((s) => s.sourceTag === tag);
            return (
              <button
                key={tag}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectMessage();
                  onClickSourceTag(tag);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 transition-colors hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-900"
              >
                <span className="font-bold text-emerald-800">{tag}</span>
                {src && (
                  <span className="max-w-[200px] truncate">
                    {src.shortTitle} · {src.articleLabel}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
