"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookOpen,
  Loader2,
  RotateCcw,
  Scale,
  Send,
  Shield,
  Sparkles,
  X,
} from "lucide-react";
import {
  ALL_JURISDICTIONS,
  type ChatApiResponse,
  type Jurisdiction,
} from "@/lib/types";
import { ChatMessageBubble, type UiChatMessage } from "./ChatMessageBubble";
import { SourcesPanel } from "./SourcesPanel";

interface HealthState {
  status: string;
  indexedArticles?: number;
  supabaseConnected?: boolean;
  hasGeminiKey?: boolean;
}

const STARTER_QUESTIONS = [
  "Quelles sont les conditions de validité de la période d'essai dans le contrat de travail au Togo ?",
  "Qui a la qualité de commerçant et quelles sont les obligations d'immatriculation au RCCM selon l'OHADA ?",
  "Comment se prouve l'existence d'un contrat de travail en droit togolais ?",
  "Quelles règles encadrent la rédaction par écrit d'un contrat à durée déterminée (CDD) au Togo ?",
];

export function LegalChatApp() {
  const [messages, setMessages] = useState<UiChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [selectedJurisdictions, setSelectedJurisdictions] = useState<Jurisdiction[]>(
    []
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthState | null>(null);

  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);
  const [activeSourceTag, setActiveSourceTag] = useState<string | null>(null);
  const [mobileSourcesOpen, setMobileSourcesOpen] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((res) => res.json())
      .then((data: HealthState) => setHealth(data))
      .catch(() => setHealth({ status: "error", supabaseConnected: false }));
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  const activeAssistantMessage =
    messages.find((m) => m.id === selectedMessageId && m.role === "assistant") ??
    [...messages].reverse().find((m) => m.role === "assistant") ??
    null;

  const toggleJurisdiction = (jur: Jurisdiction) => {
    setSelectedJurisdictions((prev) =>
      prev.includes(jur) ? prev.filter((item) => item !== jur) : [...prev, jur]
    );
  };

  const handleReset = () => {
    setMessages([]);
    setSelectedMessageId(null);
    setActiveSourceTag(null);
    setError(null);
  };

  const submitQuestion = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || isLoading) return;

    setError(null);
    setInput("");

    const userMsg: UiChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content: trimmed,
    };

    const historyPayload = messages.slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    setMessages((prev) => [...prev, userMsg]);
    setIsLoading(true);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: trimmed,
          jurisdictions:
            selectedJurisdictions.length > 0 ? selectedJurisdictions : undefined,
          history: historyPayload,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Erreur lors de l'appel à l'assistant.");
      }

      const ragData = data as ChatApiResponse;
      const assistantMsg: UiChatMessage = {
        id: `assistant-${Date.now()}`,
        role: "assistant",
        content: ragData.answer,
        grounded: ragData.grounded,
        sources: ragData.sources,
        citedSourceTags: ragData.citedSourceTags,
        latencyMs: ragData.meta.latencyMs,
      };

      setMessages((prev) => [...prev, assistantMsg]);
      setSelectedMessageId(assistantMsg.id);
      setActiveSourceTag(ragData.citedSourceTags[0] ?? ragData.sources[0]?.sourceTag ?? null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Impossible de contacter l'API juridique."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submitQuestion(input);
    }
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-100">
      {/* Barre supérieure institutionnelle */}
      <header className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-800 text-white shadow-sm">
            <Scale className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-slate-900 sm:text-base">
              Juriste Togo IA
            </h1>
            <p className="text-[11px] text-slate-500">
              Droit togolais &amp; communautaire (OHADA · UEMOA · CEDEAO)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {health && (
            <div
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium md:inline-flex ${
                health.supabaseConnected && health.hasGeminiKey
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-amber-200 bg-amber-50 text-amber-800"
              }`}
              title="État du corpus vectoriel Supabase"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  health.supabaseConnected ? "bg-emerald-500" : "bg-amber-500"
                }`}
              />
              {health.supabaseConnected
                ? `${health.indexedArticles ?? 0} articles indexés`
                : "Base hors ligne"}
            </div>
          )}

          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Nouvelle session</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileSourcesOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 lg:hidden"
          >
            <BookOpen className="h-3.5 w-3.5 text-emerald-700" />
            Sources ({activeAssistantMessage?.sources?.length ?? 0})
          </button>

          <Link
            href="/admin"
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800"
          >
            <Shield className="h-3.5 w-3.5" />
            Admin
          </Link>
        </div>
      </header>

      {/* Corps principal en 2 colonnes (Chat + Panneau de citations) */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[1fr_420px]">
        {/* Colonne gauche : Filtres + Fil de chat + Zone de saisie */}
        <section className="flex min-h-0 flex-col bg-slate-50">
          {/* Barre de filtres par ordre juridique */}
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white/80 px-4 py-2.5 sm:px-6">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Périmètre :
            </span>
            <button
              type="button"
              onClick={() => setSelectedJurisdictions([])}
              className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                selectedJurisdictions.length === 0
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              Tous
            </button>
            {ALL_JURISDICTIONS.map((jur) => {
              const active = selectedJurisdictions.includes(jur);
              return (
                <button
                  key={jur}
                  type="button"
                  onClick={() => toggleJurisdiction(jur)}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? "bg-emerald-700 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {jur}
                </button>
              );
            })}
          </div>

          {/* Fil de conversation */}
          <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
            <div className="mx-auto max-w-3xl space-y-5">
              {messages.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800">
                    <Sparkles className="h-3.5 w-3.5" />
                    RAG juridique strictement sourcé &amp; anti-hallucination
                  </div>
                  <h2 className="mt-4 text-xl font-semibold text-slate-900">
                    Posez une question sur le droit applicable au Togo
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">
                    Chaque réponse s&apos;appuie exclusivement sur les articles
                    officiels indexés (droit national togolais, Actes uniformes
                    OHADA, textes UEMOA et CEDEAO). Les sources exactes s&apos;affichent
                    automatiquement dans le panneau latéral.
                  </p>

                  <div className="mt-6 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {STARTER_QUESTIONS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => void submitQuestion(q)}
                        className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-left text-xs leading-relaxed text-slate-700 transition-all hover:border-emerald-400 hover:bg-emerald-50/50 hover:text-slate-900"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => (
                  <ChatMessageBubble
                    key={msg.id}
                    message={msg}
                    isSelectedForSources={activeAssistantMessage?.id === msg.id}
                    onSelectMessage={() => {
                      if (msg.role === "assistant") {
                        setSelectedMessageId(msg.id);
                      }
                    }}
                    onClickSourceTag={(tag) => {
                      setSelectedMessageId(msg.id);
                      setActiveSourceTag(tag);
                      setMobileSourcesOpen(true);
                    }}
                  />
                ))
              )}

              {isLoading && (
                <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 text-sm text-slate-600 shadow-sm">
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-700" />
                  <span>
                    Recherche hybride dans les codes et rédaction sourcée en cours…
                  </span>
                </div>
              )}

              {error && (
                <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>{error}</p>
                </div>
              )}

              <div ref={bottomRef} />
            </div>
          </div>

          {/* Zone de saisie */}
          <div className="shrink-0 border-t border-slate-200 bg-white px-4 py-3.5 sm:px-6">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitQuestion(input);
              }}
              className="mx-auto max-w-3xl"
            >
              <div className="flex items-end gap-2 rounded-2xl border border-slate-300 bg-slate-50 p-2 focus-within:border-emerald-600 focus-within:bg-white focus-within:ring-2 focus-within:ring-emerald-600/15">
                <textarea
                  rows={2}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Ex. : Quelle est la durée du préavis de licenciement au Togo ou comment créer une SARL OHADA ?"
                  className="max-h-36 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
                  disabled={isLoading}
                />
                <button
                  type="submit"
                  disabled={isLoading || input.trim().length < 3}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-emerald-700 px-4 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                >
                  {isLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  <span className="hidden sm:inline">Analyser</span>
                </button>
              </div>
              <p className="mt-2 text-center text-[11px] text-slate-400">
                Information juridique documentée à partir du corpus indexé — ne
                remplace pas un avocat au Barreau du Togo.
              </p>
            </form>
          </div>
        </section>

        {/* Colonne droite (Desktop) : Panneau latéral de citations */}
        <div className="hidden min-h-0 lg:block">
          <SourcesPanel
            sources={activeAssistantMessage?.sources ?? []}
            citedSourceTags={activeAssistantMessage?.citedSourceTags ?? []}
            activeSourceTag={activeSourceTag}
            onSelectSource={setActiveSourceTag}
          />
        </div>
      </div>

      {/* Tiroir mobile pour les sources */}
      {mobileSourcesOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 lg:hidden">
          <div className="relative flex h-full w-full max-w-md flex-col bg-white shadow-xl">
            <button
              type="button"
              onClick={() => setMobileSourcesOpen(false)}
              className="absolute right-3 top-3 z-10 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              aria-label="Fermer le panneau des sources"
            >
              <X className="h-4 w-4" />
            </button>
            <SourcesPanel
              sources={activeAssistantMessage?.sources ?? []}
              citedSourceTags={activeAssistantMessage?.citedSourceTags ?? []}
              activeSourceTag={activeSourceTag}
              onSelectSource={setActiveSourceTag}
            />
          </div>
        </div>
      )}
    </div>
  );
}
