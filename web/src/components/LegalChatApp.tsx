"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookOpen,
  FileSearch,
  History,
  Info,
  Loader2,
  LogIn,
  MessageSquare,
  Pencil,
  Plus,
  Scale,
  Search,
  Send,
  Shield,
  Sparkles,
  Trash2,
  UserCircle,
  X,
} from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import {
  ALL_JURISDICTIONS,
  type ConversationSummary,
  type Jurisdiction,
  type LegalDomain,
  type LegalSourceArticle,
} from "@/lib/types";
import { ChatMessageBubble, type UiChatMessage } from "./ChatMessageBubble";
import { SourcesPanel } from "./SourcesPanel";
import { ThemeToggle } from "./ThemeToggle";

interface QuotaInfo {
  planName: string;
  usedToday: number;
  dailyLimit: number;
  remaining: number;
  canExportPdf: boolean;
  isVisitor: boolean;
}

interface HealthState {
  status: string;
  indexedArticles?: number;
  supabaseConnected?: boolean;
  hasGeminiKey?: boolean;
}

const DOMAIN_FILTERS: Array<{ id: LegalDomain | "all"; label: string }> = [
  { id: "all", label: "Tous les domaines" },
  { id: "affaires", label: "Droit des affaires (OHADA)" },
  { id: "travail", label: "Droit du travail (Togo)" },
];

const STARTER_QUESTIONS = [
  "Quelles sont les conditions de constitution d'une SARL selon l'Acte uniforme OHADA (AUSCGIE) ?",
  "Quelles sont les conditions de validité et de renouvellement de la période d'essai au Togo ?",
  "Qui a la qualité de commerçant et quelles sont les obligations d'immatriculation au RCCM ?",
  "Quelles règles encadrent la forme écrite et la durée d'un CDD dans le Code du travail togolais ?",
];

export function LegalChatApp({ initialQuery }: { initialQuery?: string }) {
  const [messages, setMessages] = useState<UiChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [selectedDomain, setSelectedDomain] = useState<LegalDomain | "all">("all");
  const [selectedJurisdictions, setSelectedJurisdictions] = useState<Jurisdiction[]>(
    []
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthState | null>(null);

  // Session, Quota F8 & Historique F5
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [quota, setQuota] = useState<QuotaInfo | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    null
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  // Panneau sources droit
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);
  const [activeSourceTag, setActiveSourceTag] = useState<string | null>(null);
  const [mobileSourcesOpen, setMobileSourcesOpen] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const initialQueryHandledRef = useRef(false);

  const loadConversations = useCallback(async (token: string) => {
    try {
      const res = await fetch("/api/conversations", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setConversations(data.conversations ?? []);
      }
    } catch {
      // Ignore si hors ligne
    }
  }, []);

  const loadQuota = useCallback(async (token: string | null) => {
    try {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch("/api/quota", { headers });
      if (res.ok) {
        const data = await res.json();
        if (data.quota) setQuota(data.quota as QuotaInfo);
      }
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    fetch("/api/health")
      .then((res) => res.json())
      .then((data: HealthState) => setHealth(data))
      .catch(() => setHealth({ status: "error", supabaseConnected: false }));

    try {
      const supabase = getSupabaseBrowserClient();
      supabase.auth.getSession().then(({ data }) => {
        const token = data.session?.access_token ?? null;
        setAccessToken(token);
        void loadQuota(token);
        if (token) void loadConversations(token);
      });
    } catch {
      void loadQuota(null);
    }
  }, [loadConversations, loadQuota]);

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

  const handleNewConversation = () => {
    setMessages([]);
    setActiveConversationId(null);
    setSelectedMessageId(null);
    setActiveSourceTag(null);
    setError(null);
  };

  const handleOpenConversation = async (convId: string) => {
    if (!accessToken) return;
    setError(null);
    try {
      const res = await fetch(`/api/conversations/${convId}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) throw new Error("Impossible de charger cette conversation.");
      const data = await res.json();

      const loaded: UiChatMessage[] = (data.messages ?? []).map(
        (m: UiChatMessage, idx: number, arr: UiChatMessage[]) => ({
          ...m,
          questionText:
            m.role === "assistant" && idx > 0 ? arr[idx - 1]?.content : undefined,
        })
      );

      setMessages(loaded);
      setActiveConversationId(convId);
      const lastAssistant = [...loaded]
        .reverse()
        .find((m) => m.role === "assistant");
      setSelectedMessageId(lastAssistant?.id ?? null);
      setActiveSourceTag(
        lastAssistant?.citedSourceTags?.[0] ??
          lastAssistant?.sources?.[0]?.sourceTag ??
          null
      );
      setHistoryOpen(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erreur de chargement de l'historique."
      );
    }
  };

  const handleRenameConversation = async (convId: string) => {
    if (!accessToken || !renameDraft.trim()) {
      setRenamingId(null);
      return;
    }
    const res = await fetch(`/api/conversations/${convId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ title: renameDraft.trim() }),
    });
    if (res.ok) {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId ? { ...c, title: renameDraft.trim() } : c
        )
      );
    }
    setRenamingId(null);
  };

  const handleDeleteConversation = async (convId: string) => {
    if (!accessToken) return;
    const res = await fetch(`/api/conversations/${convId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.ok) {
      setConversations((prev) => prev.filter((c) => c.id !== convId));
      if (activeConversationId === convId) {
        handleNewConversation();
      }
    }
  };

  const submitQuestion = useCallback(
    async (questionText: string) => {
      const trimmed = questionText.trim();
      if (!trimmed || isLoading) return;

      setError(null);
      setInput("");

      const userMsgId = `user-${Date.now()}`;
      const tempAssistantId = `assistant-${Date.now() + 1}`;

      const userMsg: UiChatMessage = {
        id: userMsgId,
        role: "user",
        content: trimmed,
      };
      const streamingPlaceholder: UiChatMessage = {
        id: tempAssistantId,
        role: "assistant",
        content: "",
        questionText: trimmed,
        isStreaming: true,
        sources: [],
        citedSourceTags: [],
      };

      const historyPayload = messages.slice(-6).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      setMessages((prev) => [...prev, userMsg, streamingPlaceholder]);
      setSelectedMessageId(tempAssistantId);
      setIsLoading(true);

      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

        const response = await fetch("/api/chat", {
          method: "POST",
          headers,
          body: JSON.stringify({
            question: trimmed,
            conversationId: activeConversationId ?? undefined,
            domains: selectedDomain === "all" ? undefined : [selectedDomain],
            jurisdictions:
              selectedJurisdictions.length > 0 ? selectedJurisdictions : undefined,
            history: historyPayload,
            stream: true,
          }),
        });

        if (!response.ok) {
          const errData = await response.json().catch(() => ({}));
          throw new Error(errData.error || "Erreur lors de l'appel à Baolex.");
        }

        if (!response.body) {
          throw new Error("Flux de réponse indisponible.");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            const cleaned = line.trim();
            if (!cleaned) continue;
            const event = JSON.parse(cleaned) as Record<string, unknown>;

            if (event.type === "sources") {
              const sources = (event.sources ?? []) as LegalSourceArticle[];
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === tempAssistantId ? { ...m, sources } : m
                )
              );
              if (sources[0]) setActiveSourceTag(sources[0].sourceTag);
            } else if (event.type === "delta") {
              const delta = String(event.text ?? "");
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === tempAssistantId
                    ? { ...m, content: m.content + delta }
                    : m
                )
              );
            } else if (event.type === "done") {
              const meta = (event.meta ?? {}) as Record<string, unknown>;
              const citedTags = (event.citedSourceTags ?? []) as string[];
              const persistedId = (event.messageId as string | null) ?? tempAssistantId;
              const convId = (event.conversationId as string | null) ?? activeConversationId;

              setMessages((prev) =>
                prev.map((m) =>
                  m.id === tempAssistantId
                    ? {
                        ...m,
                        id: persistedId,
                        content: String(event.answer ?? m.content),
                        grounded: Boolean(event.grounded),
                        citedSourceTags: citedTags,
                        isStreaming: false,
                        latencyMs: Number(meta.latencyMs ?? 0),
                        estimatedCostFcfa: Number(meta.estimatedCostFcfa ?? 0),
                      }
                    : m
                )
              );
              setSelectedMessageId(persistedId);
              if (citedTags[0]) setActiveSourceTag(citedTags[0]);
              if (convId) {
                setActiveConversationId(convId);
                if (accessToken) void loadConversations(accessToken);
              }
              void loadQuota(accessToken);
            } else if (event.type === "error") {
              throw new Error(String(event.error ?? "Erreur de génération."));
            }
          }
        }
      } catch (err) {
        setMessages((prev) => prev.filter((m) => m.id !== tempAssistantId));
        setError(
          err instanceof Error
            ? err.message
            : "Impossible de contacter l'API Baolex."
        );
      } finally {
        setIsLoading(false);
      }
    },
    [
      accessToken,
      activeConversationId,
      isLoading,
      loadConversations,
      messages,
      selectedDomain,
      selectedJurisdictions,
    ]
  );

  // Permet de lancer une question pré-remplie depuis /recherche (?q=...)
  useEffect(() => {
    if (initialQuery && !initialQueryHandledRef.current) {
      initialQueryHandledRef.current = true;
      setInput(initialQuery);
    }
  }, [initialQuery]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submitQuestion(input);
    }
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-100">
      {/* F10 — Bandeau permanent d'avertissement */}
      <div className="flex shrink-0 items-center justify-center gap-2 bg-slate-900 px-4 py-1.5 text-center text-[11px] text-slate-200">
        <Info className="h-3.5 w-3.5 shrink-0 text-amber-400" />
        <span>
          <strong>Baolex</strong> est un outil d&apos;aide à la recherche juridique
          (OHADA &amp; droit togolais) fondé sur un corpus contrôlé — il ne
          remplace pas un avocat.
        </span>
      </div>

      {/* Barre supérieure Baolex */}
      <header className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            title="Historique des conversations (F5)"
          >
            <History className="h-4 w-4" />
          </button>

          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-800 text-white shadow-sm">
            <Scale className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold tracking-tight text-slate-900 sm:text-base">
                Baolex
              </h1>
              <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                MVP v1.0
              </span>
            </div>
            <p className="hidden text-[11px] text-slate-500 sm:block">
              IA juridique sourcée · OHADA &amp; Droit togolais
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {health && (
            <div
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium xl:inline-flex ${
                health.supabaseConnected && health.hasGeminiKey
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-amber-200 bg-amber-50 text-amber-800"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  health.supabaseConnected ? "bg-emerald-500" : "bg-amber-500"
                }`}
              />
              {health.supabaseConnected
                ? `${health.indexedArticles ?? 0} passages actifs`
                : "Base hors ligne"}
            </div>
          )}

          {quota && (
            <Link
              href="/tarifs"
              className="hidden items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-emerald-400 xl:inline-flex"
              title={`Plan actif : ${quota.planName}`}
            >
              {quota.remaining}/{quota.dailyLimit} q. restantes
            </Link>
          )}

          <Link
            href="/verifier"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <FileSearch className="h-3.5 w-3.5 text-emerald-700" />
            <span className="hidden md:inline">Vérifier doc</span>
          </Link>

          <Link
            href="/recherche"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Search className="h-3.5 w-3.5 text-emerald-700" />
            <span className="hidden sm:inline">Textes</span>
          </Link>

          <button
            type="button"
            onClick={handleNewConversation}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            title="Nouvelle conversation"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>

          <ThemeToggle />

          <button
            type="button"
            onClick={() => setMobileSourcesOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 lg:hidden"
          >
            <BookOpen className="h-3.5 w-3.5 text-emerald-700" />
            ({activeAssistantMessage?.sources?.length ?? 0})
          </button>

          {accessToken ? (
            <Link
              href="/compte"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <UserCircle className="h-3.5 w-3.5 text-emerald-700" />
              <span className="hidden md:inline">Compte</span>
            </Link>
          ) : (
            <Link
              href="/connexion"
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Connexion</span>
            </Link>
          )}

          <Link
            href="/admin"
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
            title="Espace Administrateur"
          >
            <Shield className="h-3.5 w-3.5" />
          </Link>
        </div>
      </header>

      {/* Corps principal */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Tiroir / Panneau latéral gauche : Historique F5 */}
        {historyOpen && (
          <aside className="flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Historique (F5)
              </span>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {!accessToken ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-xs text-slate-500">
                  <p className="font-medium text-slate-700">
                    Connectez-vous pour conserver votre historique
                  </p>
                  <p className="mt-1 text-[11px]">
                    Vos recherches, citations et conversations seront sauvegardées
                    en toute confidentialité.
                  </p>
                </div>
              ) : conversations.length === 0 ? (
                <p className="px-2 py-4 text-center text-xs text-slate-400">
                  Aucune conversation enregistrée pour le moment.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {conversations.map((conv) => (
                    <div
                      key={conv.id}
                      className={`group flex items-center justify-between gap-1.5 rounded-xl px-2.5 py-2 text-xs transition-colors ${
                        activeConversationId === conv.id
                          ? "bg-emerald-50 text-emerald-900"
                          : "text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      {renamingId === conv.id ? (
                        <input
                          type="text"
                          autoFocus
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => void handleRenameConversation(conv.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              void handleRenameConversation(conv.id);
                            }
                            if (e.key === "Escape") setRenamingId(null);
                          }}
                          className="flex-1 rounded border border-emerald-400 bg-white px-2 py-0.5 text-xs focus:outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleOpenConversation(conv.id)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <MessageSquare className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span className="truncate">{conv.title}</span>
                        </button>
                      )}

                      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingId(conv.id);
                            setRenameDraft(conv.title);
                          }}
                          className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                          title="Renommer"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteConversation(conv.id)}
                          className="rounded p-1 text-slate-400 hover:bg-white hover:text-red-600"
                          title="Supprimer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Zone principale Chat + Panneau sources */}
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[1fr_430px]">
          <section className="flex min-h-0 flex-col bg-slate-50">
            {/* Barre de filtres */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white/85 px-4 py-2.5 sm:px-6">
              <div className="flex flex-wrap items-center gap-1.5">
                {DOMAIN_FILTERS.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setSelectedDomain(d.id)}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                      selectedDomain === d.id
                        ? "bg-slate-900 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {ALL_JURISDICTIONS.map((jur) => {
                  const active = selectedJurisdictions.includes(jur);
                  return (
                    <button
                      key={jur}
                      type="button"
                      onClick={() => toggleJurisdiction(jur)}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                        active
                          ? "bg-emerald-700 text-white"
                          : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                      }`}
                    >
                      {jur}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Fil de conversation */}
            <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
              <div className="mx-auto max-w-3xl space-y-5">
                {messages.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800">
                      <Sparkles className="h-3.5 w-3.5" />
                      Streaming sourcé · Corpus contrôlé &amp; Registre F15
                    </div>
                    <h2 className="mt-4 text-xl font-semibold text-slate-900">
                      Interrogez le droit OHADA et le droit du travail togolais
                    </h2>
                    <p className="mt-2 text-sm leading-relaxed text-slate-600">
                      Baolex répond en continu à partir des passages officiels
                      indexés, cite chaque article et son statut, et refuse
                      d&apos;extrapoler hors corpus.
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
                      accessToken={accessToken}
                      canExportPdf={Boolean(quota?.canExportPdf)}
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
                    placeholder="Posez une question en français sur un Acte uniforme OHADA ou le Code du travail togolais…"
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
                    <span className="hidden sm:inline">Rechercher</span>
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span>
                    {quota
                      ? `${quota.planName} · ${quota.remaining}/${quota.dailyLimit} question(s) restante(s) aujourd'hui`
                      : "Baolex · OHADA & Droit togolais"}
                  </span>
                  <div className="flex items-center gap-3">
                    <Link href="/tarifs" className="hover:text-slate-700 hover:underline">
                      Tarifs
                    </Link>
                    <Link href="/a-propos" className="hover:text-slate-700 hover:underline">
                      À propos
                    </Link>
                    <Link href="/mentions-legales" className="hover:text-slate-700 hover:underline">
                      CGU &amp; Confidentialité
                    </Link>
                  </div>
                </div>
              </form>
            </div>
          </section>

          {/* Panneau latéral droit */}
          <div className="hidden min-h-0 lg:block">
            <SourcesPanel
              sources={activeAssistantMessage?.sources ?? []}
              citedSourceTags={activeAssistantMessage?.citedSourceTags ?? []}
              activeSourceTag={activeSourceTag}
              onSelectSource={setActiveSourceTag}
            />
          </div>
        </div>
      </div>

      {/* Tiroir mobile sources */}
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
