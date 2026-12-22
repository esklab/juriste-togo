"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BookMarked,
  Check,
  Copy,
  FileDown,
  Loader2,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  User,
} from "lucide-react";
import {
  exportSourcedAnswerToPdf,
  formatSourcedAnswerForCopy,
} from "@/lib/export-answer";
import type { LegalSourceArticle } from "@/lib/types";

export interface UiChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  questionText?: string;
  grounded?: boolean;
  isStreaming?: boolean;
  sources?: LegalSourceArticle[];
  citedSourceTags?: string[];
  latencyMs?: number;
  estimatedCostFcfa?: number;
}

interface ChatMessageBubbleProps {
  message: UiChatMessage;
  isSelectedForSources: boolean;
  accessToken?: string | null;
  canExportPdf?: boolean;
  onSelectMessage: () => void;
  onClickSourceTag: (tag: string) => void;
}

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
  accessToken,
  canExportPdf = false,
  onSelectMessage,
  onClickSourceTag,
}: ChatMessageBubbleProps) {
  const [pendingRating, setPendingRating] = useState<"useful" | "incorrect" | null>(
    null
  );
  const [comment, setComment] = useState("");
  const [submittingFeedback, setSubmittingFeedback] = useState(false);
  const [submittedRating, setSubmittedRating] = useState<
    "useful" | "incorrect" | null
  >(null);
  const [copiedAnswer, setCopiedAnswer] = useState(false);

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

  const sendFeedback = async (
    rating: "useful" | "incorrect",
    noteText?: string
  ) => {
    setSubmittingFeedback(true);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

      const isUuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          message.id
        );

      const res = await fetch("/api/feedback", {
        method: "POST",
        headers,
        body: JSON.stringify({
          messageId: isUuid ? message.id : null,
          question: message.questionText ?? "Question utilisateur",
          answer: message.content,
          rating,
          comment: noteText?.trim() || null,
          sources: sources.map((s) => ({
            sourceTag: s.sourceTag,
            chunkId: s.chunkId,
            citation: s.citation,
            jurisdiction: s.jurisdiction,
          })),
        }),
      });

      if (res.ok) {
        setSubmittedRating(rating);
        setPendingRating(null);
        setComment("");
      }
    } finally {
      setSubmittingFeedback(false);
    }
  };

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
        {message.isStreaming ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-700" />
            Rédaction sourcée en flux…
          </span>
        ) : message.grounded ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">
            <ShieldCheck className="h-3.5 w-3.5" />
            Réponse sourcée ({citedTags.length} référence
            {citedTags.length > 1 ? "s" : ""})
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
              {sources.length} passage{sources.length > 1 ? "s" : ""}
            </span>
          )}
          {typeof message.latencyMs === "number" && (
            <span>{(message.latencyMs / 1000).toFixed(1)} s</span>
          )}
          {typeof message.estimatedCostFcfa === "number" &&
            message.estimatedCostFcfa > 0 && (
              <span title="Coût IA estimé (objectif Baolex < 30 FCFA)">
                ~{message.estimatedCostFcfa.toFixed(1)} FCFA
              </span>
            )}
        </div>
      </div>

      {/* Corps structuré de la réponse */}
      <div className="space-y-3 text-sm leading-relaxed text-slate-700">
        {paragraphs.map((para, pIdx) => {
          const lines = para.split("\n");
          const isList =
            lines.length > 0 && lines.every((l) => /^[-•*]\s+/.test(l.trim()));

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

      {/* Citations cliquables + F7 Retours qualité */}
      {!message.isStreaming && (
        <div className="mt-4 space-y-3 border-t border-slate-100 pt-3">
          {citedTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500">
                Sources citées :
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

          {/* F7 : Retours qualité + F13 : Copier / Exporter PDF */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex flex-wrap items-center justify-between gap-2"
          >
            {submittedRating ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                <Check className="h-3.5 w-3.5" />
                Merci ! Retour «{" "}
                {submittedRating === "useful" ? "Utile" : "Incorrect"} » transmis
                pour relecture juridique.
              </span>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-400">
                  Cette réponse est-elle exacte ?
                </span>
                <button
                  type="button"
                  disabled={submittingFeedback}
                  onClick={() => setPendingRating("useful")}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                    pendingRating === "useful"
                      ? "border-emerald-500 bg-emerald-50 text-emerald-800"
                      : "border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  <ThumbsUp className="h-3 w-3" />
                  Utile
                </button>
                <button
                  type="button"
                  disabled={submittingFeedback}
                  onClick={() => setPendingRating("incorrect")}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                    pendingRating === "incorrect"
                      ? "border-red-400 bg-red-50 text-red-800"
                      : "border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  <ThumbsDown className="h-3 w-3" />
                  Incorrect
                </button>
              </div>
            )}

            {/* F13 : Copier ou Exporter PDF avec citations */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const txt = formatSourcedAnswerForCopy(
                      message.questionText ?? "",
                      message.content,
                      sources,
                      citedTags
                    );
                    await navigator.clipboard.writeText(txt);
                    setCopiedAnswer(true);
                    setTimeout(() => setCopiedAnswer(false), 2000);
                  } catch {
                    // Ignore
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
              >
                {copiedAnswer ? (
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

              {canExportPdf ? (
                <button
                  type="button"
                  onClick={() =>
                    exportSourcedAnswerToPdf(
                      message.questionText ?? "",
                      message.content,
                      sources,
                      citedTags
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                >
                  <FileDown className="h-3 w-3" />
                  PDF
                </button>
              ) : (
                <Link
                  href="/tarifs"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-400 hover:text-slate-700"
                  title="L'export PDF sourcé est inclus dans les plans Étudiant et Pro"
                >
                  <FileDown className="h-3 w-3" />
                  PDF (Pro)
                </Link>
              )}
            </div>
          </div>

          {pendingRating && !submittedRating && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="rounded-xl border border-slate-200 bg-slate-50 p-3"
            >
              <textarea
                rows={2}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder={
                  pendingRating === "incorrect"
                    ? "Précisez l'erreur ou l'article manquant pour nos juristes relecteurs…"
                    : "Commentaire facultatif…"
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
              <div className="mt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPendingRating(null);
                    setComment("");
                  }}
                  className="rounded-lg px-2.5 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-200"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  disabled={submittingFeedback}
                  onClick={() => void sendFeedback(pendingRating, comment)}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {submittingFeedback && (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  )}
                  Envoyer le retour
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
