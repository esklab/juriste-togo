"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Database,
  Eye,
  FileText,
  Loader2,
  Lock,
  LogOut,
  Scale,
  ShieldAlert,
  Trash2,
  Upload,
} from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { ALL_JURISDICTIONS, type Jurisdiction } from "@/lib/types";
import { JurisdictionBadge } from "./JurisdictionBadge";

interface IndexedDocumentSummary {
  document_id: string;
  jurisdiction: Jurisdiction;
  norm_type: string;
  hierarchy_rank: number;
  document_title: string;
  short_title: string;
  reference_number: string | null;
  adoption_date: string | null;
  source_file: string;
  source_url: string | null;
  is_test_fixture: boolean;
  article_count: number;
  total_chars: number;
  last_updated_at: string;
}

interface PreviewChunk {
  chunkId: string;
  articleLabel: string;
  contextPath: string;
  citation: string;
  charCount: number;
  excerpt: string;
}

interface PreviewResult {
  documentId: string;
  totalArticles: number;
  totalChunks: number;
  warnings: string[];
  previewChunks: PreviewChunk[];
}

const NORM_DEFAULTS: Record<Jurisdiction, { normType: string; rank: number }> = {
  TOGO: { normType: "Loi / Code national togolais", rank: 2 },
  OHADA: { normType: "Acte uniforme OHADA", rank: 1 },
  UEMOA: { normType: "Règlement / Directive UEMOA", rank: 1 },
  CEDEAO: { normType: "Acte additionnel / Protocole CEDEAO", rank: 1 },
};

export function AdminCorpusStudio() {
  // État d'authentification Supabase Auth
  const [authLoading, setAuthLoading] = useState(true);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [accessDeniedMsg, setAccessDeniedMsg] = useState<string | null>(null);

  // Formulaire de connexion
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Inventaire du corpus
  const [documents, setDocuments] = useState<IndexedDocumentSummary[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Formulaire d'ingestion (alimentation du RAG)
  const [inputMode, setInputMode] = useState<"file" | "text">("file");
  const [file, setFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState("");
  const [title, setTitle] = useState("");
  const [shortTitle, setShortTitle] = useState("");
  const [jurisdiction, setJurisdiction] = useState<Jurisdiction>("TOGO");
  const [normType, setNormType] = useState(NORM_DEFAULTS.TOGO.normType);
  const [hierarchyRank, setHierarchyRank] = useState(NORM_DEFAULTS.TOGO.rank);
  const [referenceNumber, setReferenceNumber] = useState("");
  const [adoptionDate, setAdoptionDate] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [isTestFixture, setIsTestFixture] = useState(false);

  const [ingesting, setIngesting] = useState(false);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const verifyAndLoadDocuments = useCallback(async (token: string) => {
    setDocsLoading(true);
    setAccessDeniedMsg(null);
    try {
      const res = await fetch("/api/admin/documents", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();

      if (res.status === 403) {
        setAccessDeniedMsg(data.error || "Accès refusé : rôle admin requis.");
        setAccessToken(null);
        return;
      }
      if (!res.ok) {
        throw new Error(data.error || "Impossible de vérifier la session admin.");
      }

      setAccessToken(token);
      setAdminEmail(data.adminEmail ?? null);
      setDocuments(data.documents ?? []);
    } catch (err) {
      setAccessDeniedMsg(
        err instanceof Error ? err.message : "Erreur de connexion admin."
      );
      setAccessToken(null);
    } finally {
      setDocsLoading(false);
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    supabase.auth
      .getSession()
      .then(({ data }) => {
        const token = data.session?.access_token;
        if (token) {
          void verifyAndLoadDocuments(token);
        } else {
          setAuthLoading(false);
        }
      })
      .catch(() => setAuthLoading(false));
  }, [verifyAndLoadDocuments]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setAccessDeniedMsg(null);
    setLoginLoading(true);

    try {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error || !data.session?.access_token) {
        throw new Error(error?.message || "Identifiants invalides.");
      }

      await verifyAndLoadDocuments(data.session.access_token);
    } catch (err) {
      setLoginError(
        err instanceof Error ? err.message : "Échec de l'authentification."
      );
    } finally {
      setLoginLoading(false);
    }
  };

  const handleSignOut = async () => {
    const supabase = getSupabaseBrowserClient();
    await supabase.auth.signOut();
    setAccessToken(null);
    setAdminEmail(null);
    setDocuments([]);
    setPreview(null);
    setAccessDeniedMsg(null);
  };

  const handleJurisdictionChange = (jur: Jurisdiction) => {
    setJurisdiction(jur);
    setNormType(NORM_DEFAULTS[jur].normType);
    setHierarchyRank(NORM_DEFAULTS[jur].rank);
  };

  const runIngestion = async (dryRun: boolean) => {
    if (!accessToken) return;
    setFeedback(null);
    setIngesting(true);

    try {
      const formData = new FormData();
      if (inputMode === "file" && file) {
        formData.append("file", file);
      } else {
        formData.append("rawText", rawText);
      }

      formData.append("title", title);
      if (shortTitle.trim()) formData.append("shortTitle", shortTitle.trim());
      formData.append("jurisdiction", jurisdiction);
      formData.append("normType", normType);
      formData.append("hierarchyRank", String(hierarchyRank));
      if (referenceNumber.trim()) {
        formData.append("referenceNumber", referenceNumber.trim());
      }
      if (adoptionDate.trim()) formData.append("adoptionDate", adoptionDate.trim());
      if (sourceUrl.trim()) formData.append("sourceUrl", sourceUrl.trim());
      formData.append("isTestFixture", String(isTestFixture));
      formData.append("dryRun", String(dryRun));

      const res = await fetch("/api/admin/ingest", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Erreur lors de l'analyse du texte.");
      }

      if (dryRun) {
        setPreview(data as PreviewResult);
        setFeedback({
          type: "success",
          text: `Aperçu prêt : ${data.totalArticles} article(s) détecté(s) (${data.totalChunks} chunk(s)). Vérifiez ci-dessous puis cliquez sur « Indexer dans Supabase ».`,
        });
      } else {
        setPreview(null);
        setFile(null);
        setRawText("");
        setTitle("");
        setShortTitle("");
        setReferenceNumber("");
        setAdoptionDate("");
        setSourceUrl("");
        setFeedback({
          type: "success",
          text: `Succès : ${data.indexedChunks} chunk(s) (${data.totalArticles} articles) ont été vectorisés avec Gemini et enregistrés dans Supabase pgvector.`,
        });
        await verifyAndLoadDocuments(accessToken);
      }
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Échec de l'ingestion.",
      });
    } finally {
      setIngesting(false);
    }
  };

  const handleDeleteDocument = async (doc: IndexedDocumentSummary) => {
    if (!accessToken) return;
    const confirmed = window.confirm(
      `Supprimer définitivement « ${doc.document_title} » (${doc.article_count} articles) de la base vectorielle ?`
    );
    if (!confirmed) return;

    setDeletingId(doc.document_id);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/admin/documents/${encodeURIComponent(doc.document_id)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Échec de la suppression.");
      }
      setFeedback({
        type: "success",
        text: `Document supprimé (${data.deletedChunks} article(s) retiré(s) du corpus).`,
      });
      await verifyAndLoadDocuments(accessToken);
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Erreur lors de la suppression.",
      });
    } finally {
      setDeletingId(null);
    }
  };

  // 1. Chargement initial de session
  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100">
        <div className="flex items-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-emerald-700" />
          Vérification de la session administrateur…
        </div>
      </div>
    );
  }

  // 2. Écran de connexion Admin (si non connecté ou rôle non-admin)
  if (!accessToken) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-100 px-4 py-12">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
              <Lock className="h-5 w-5" />
            </div>
            <Link
              href="/"
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Retour au chat
            </Link>
          </div>

          <h1 className="mt-5 text-xl font-bold text-slate-900">
            Administration du Corpus Juridique
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
            Accès réservé aux administrateurs habilités à importer, découper par
            article et indexer les lois togolaises, OHADA, UEMOA et CEDEAO.
          </p>

          {accessDeniedMsg && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
              <div className="flex items-start gap-2">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">{accessDeniedMsg}</p>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-amber-800">
                    Pour promouvoir un compte en administrateur dans Supabase SQL
                    Editor, attribuez{" "}
                    <code className="rounded bg-amber-100 px-1 py-0.5">
                      raw_app_meta_data
                    </code>{" "}
                    avec{" "}
                    <code className="rounded bg-amber-100 px-1 py-0.5">
                      {`{"role": "admin"}`}
                    </code>
                    .
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="mt-2.5 text-[11px] font-semibold underline"
              >
                Se déconnecter et changer de compte
              </button>
            </div>
          )}

          {loginError && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{loginError}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Adresse e-mail administrateur
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@domaine.tg"
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/15"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Mot de passe
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/15"
              />
            </div>

            <button
              type="submit"
              disabled={loginLoading}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:bg-slate-400"
            >
              {loginLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Lock className="h-4 w-4" />
              )}
              Se connecter à l&apos;espace Admin
            </button>
          </form>
        </div>
      </div>
    );
  }

  // 3. Atelier Admin authentifié
  const totalArticlesCount = documents.reduce(
    (sum, d) => sum + Number(d.article_count),
    0
  );

  return (
    <div className="min-h-screen bg-slate-100">
      <header className="border-b border-slate-200 bg-white px-4 py-3.5 sm:px-6">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white">
              <Scale className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-slate-900 sm:text-base">
                Studio d&apos;Ingestion — Corpus Juridique (Admin)
              </h1>
              <p className="text-[11px] text-slate-500">
                Connecté en tant que <strong>{adminEmail}</strong> ·{" "}
                {documents.length} texte(s) · {totalArticlesCount} articles indexés
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Chat public
            </Link>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-red-50 hover:text-red-700"
            >
              <LogOut className="h-3.5 w-3.5" />
              Déconnexion
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        {feedback && (
          <div
            className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs ${
              feedback.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-red-200 bg-red-50 text-red-900"
            }`}
          >
            {feedback.type === "success" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <p>{feedback.text}</p>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.15fr_0.85fr]">
          {/* Colonne 1 : Ajout & Indexation d'un texte juridique */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-center gap-2">
              <Upload className="h-4 w-4 text-emerald-700" />
              <h2 className="text-base font-semibold text-slate-900">
                Alimenter la base juridique (RAG)
              </h2>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Importez un texte officiel (.pdf, .txt, .md) ou collez son contenu.
              Le système découpe automatiquement par article avec sa hiérarchie
              (Livre, Titre, Chapitre), calcule les embeddings Gemini et les
              indexe dans Supabase <code>pgvector</code>.
            </p>

            {/* Sélecteur Fichier vs Texte collé */}
            <div className="mt-5 flex gap-2 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setInputMode("file")}
                className={`flex-1 rounded-lg py-2 text-xs font-semibold transition-colors ${
                  inputMode === "file"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Importer un fichier (PDF / TXT / MD)
              </button>
              <button
                type="button"
                onClick={() => setInputMode("text")}
                className={`flex-1 rounded-lg py-2 text-xs font-semibold transition-colors ${
                  inputMode === "text"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Coller le texte officiel
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {inputMode === "file" ? (
                <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center transition-colors hover:border-emerald-500 hover:bg-emerald-50/30">
                  <FileText className="h-7 w-7 text-slate-400" />
                  <span className="mt-2 text-xs font-semibold text-slate-700">
                    {file ? file.name : "Cliquez pour choisir un fichier juridique"}
                  </span>
                  <span className="mt-1 text-[11px] text-slate-500">
                    PDF (avec texte sélectionnable), TXT ou Markdown · 15 Mo max
                  </span>
                  <input
                    type="file"
                    accept=".pdf,.txt,.md"
                    className="hidden"
                    onChange={(e) => {
                      const picked = e.target.files?.[0] ?? null;
                      setFile(picked);
                      setPreview(null);
                      if (picked && !title) {
                        setTitle(
                          picked.name
                            .replace(/\.[^.]+$/, "")
                            .replace(/[_-]+/g, " ")
                        );
                      }
                    }}
                  />
                </label>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Texte officiel complet (avec en-têtes Article 1er, Article 2…)
                  </label>
                  <textarea
                    rows={7}
                    value={rawText}
                    onChange={(e) => {
                      setRawText(e.target.value);
                      setPreview(null);
                    }}
                    placeholder={"TITRE PREMIER : DISPOSITIONS GÉNÉRALES\n\nArticle premier : ...\n\nArticle 2 : ..."}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 p-3 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/15"
                  />
                </div>
              )}

              {/* Métadonnées juridiques */}
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Intitulé officiel complet *
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Ex. : Loi n° 2021-012 du 18 juin 2021 portant Code du travail"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Nom court (citations)
                  </label>
                  <input
                    type="text"
                    value={shortTitle}
                    onChange={(e) => setShortTitle(e.target.value)}
                    placeholder="Ex. : Code du travail (Togo)"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Ordre juridique *
                  </label>
                  <select
                    value={jurisdiction}
                    onChange={(e) =>
                      handleJurisdictionChange(e.target.value as Jurisdiction)
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  >
                    {ALL_JURISDICTIONS.map((jur) => (
                      <option key={jur} value={jur}>
                        {jur}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Type de norme
                  </label>
                  <input
                    type="text"
                    value={normType}
                    onChange={(e) => setNormType(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Rang hiérarchique (1 = suprême)
                  </label>
                  <select
                    value={hierarchyRank}
                    onChange={(e) => setHierarchyRank(Number(e.target.value))}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  >
                    <option value={1}>
                      1 — Constitution / Acte uniforme OHADA / Règlement UEMOA
                    </option>
                    <option value={2}>2 — Loi organique / Code / Loi</option>
                    <option value={3}>3 — Décret / Ordonnance</option>
                    <option value={4}>4 — Arrêté / Circulaire</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Numéro de référence officiel
                  </label>
                  <input
                    type="text"
                    value={referenceNumber}
                    onChange={(e) => setReferenceNumber(e.target.value)}
                    placeholder="Ex. : Loi n° 2021-012"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Date d&apos;adoption (AAAA-MM-JJ)
                  </label>
                  <input
                    type="date"
                    value={adoptionDate}
                    onChange={(e) => setAdoptionDate(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700">
                    URL officielle (Journal Officiel, OHADA.com…)
                  </label>
                  <input
                    type="url"
                    value={sourceUrl}
                    onChange={(e) => setSourceUrl(e.target.value)}
                    placeholder="https://..."
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={isTestFixture}
                  onChange={(e) => setIsTestFixture(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                />
                Marquer comme jeu de test technique (exclu des recherches publiques)
              </label>

              {/* Actions en 2 étapes : Aperçu puis Indexation */}
              <div className="flex flex-wrap gap-3 pt-2">
                <button
                  type="button"
                  disabled={ingesting || !title.trim()}
                  onClick={() => void runIngestion(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {ingesting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                  1. Prévisualiser le découpage
                </button>

                <button
                  type="button"
                  disabled={ingesting || !title.trim()}
                  onClick={() => void runIngestion(false)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                >
                  {ingesting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Database className="h-4 w-4" />
                  )}
                  2. Vectoriser &amp; Indexer dans Supabase
                </button>
              </div>
            </div>

            {/* Aperçu des articles découpés (Dry-run) */}
            {preview && (
              <div className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-emerald-900">
                    Aperçu du découpage ({preview.totalArticles} articles /{" "}
                    {preview.totalChunks} chunks)
                  </h3>
                  <span className="font-mono text-[11px] text-emerald-800">
                    {preview.documentId}
                  </span>
                </div>
                <div className="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
                  {preview.previewChunks.map((chunk) => (
                    <div
                      key={chunk.chunkId}
                      className="rounded-lg border border-emerald-200/70 bg-white p-2.5 text-xs"
                    >
                      <p className="font-semibold text-slate-900">
                        {chunk.citation}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-600">
                        {chunk.excerpt}
                      </p>
                    </div>
                  ))}
                  {preview.totalChunks > preview.previewChunks.length && (
                    <p className="text-center text-[11px] text-emerald-800">
                      + {preview.totalChunks - preview.previewChunks.length} autres
                      articles prêts à être indexés.
                    </p>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Colonne 2 : Inventaire des textes déjà indexés */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-emerald-700" />
                <h2 className="text-base font-semibold text-slate-900">
                  Corpus actuellement indexé
                </h2>
              </div>
              {docsLoading && (
                <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Tous les articles présents ci-dessous sont immédiatement
              interrogeables par l&apos;assistant IA (sauf les jeux de test).
            </p>

            <div className="mt-4 space-y-3">
              {documents.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
                  Aucun texte juridique n&apos;est encore indexé dans Supabase.
                  Utilisez le formulaire ci-contre pour ajouter votre premier Code
                  ou Acte uniforme.
                </div>
              ) : (
                documents.map((doc) => (
                  <div
                    key={doc.document_id}
                    className="rounded-xl border border-slate-200 p-3.5 transition-colors hover:border-slate-300"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <JurisdictionBadge
                          jurisdiction={doc.jurisdiction}
                          compact
                        />
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                          {doc.article_count} articles
                        </span>
                        {doc.is_test_fixture && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-900">
                            Test
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={deletingId === doc.document_id}
                        onClick={() => void handleDeleteDocument(doc)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                        title="Supprimer / Abroger ce texte de la base"
                      >
                        {deletingId === doc.document_id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Trash2 className="h-4 w-4" />
                        )}
                      </button>
                    </div>

                    <h3 className="mt-2 text-xs font-semibold text-slate-900">
                      {doc.document_title}
                    </h3>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                      <span>{doc.norm_type}</span>
                      {doc.reference_number && <span>{doc.reference_number}</span>}
                      {doc.adoption_date && <span>Adopté le {doc.adoption_date}</span>}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
