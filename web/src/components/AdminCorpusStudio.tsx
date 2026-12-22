"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  Database,
  Eye,
  FileCheck2,
  FileText,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Power,
  Scale,
  ShieldAlert,
  Trash2,
  Upload,
} from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import {
  ALL_JURISDICTIONS,
  type AccessMode,
  type AcquisitionMode,
  type CorpusModule,
  type DocumentStatus,
  type Jurisdiction,
  type LegalDomain,
} from "@/lib/types";
import { JurisdictionBadge } from "./JurisdictionBadge";

interface IndexedDocumentSummary {
  document_id: string;
  jurisdiction: Jurisdiction;
  domain: LegalDomain;
  module: CorpusModule;
  norm_type: string;
  hierarchy_rank: number;
  document_title: string;
  short_title: string;
  reference_number: string | null;
  adoption_date: string | null;
  effective_date: string | null;
  status: DocumentStatus;
  version_label: string;
  access_mode: AccessMode;
  is_active: boolean;
  is_test_fixture: boolean;
  source_file: string;
  source_url: string | null;
  origin_name: string | null;
  origin_url: string | null;
  acquisition_mode: AcquisitionMode | null;
  rights_holder: string | null;
  verified_by: string | null;
  verified_at: string | null;
  article_count: number;
  total_chars: number;
  last_updated_at: string;
}

interface AuditLogEntry {
  id: number;
  actor_email: string;
  action: string;
  target_type: string;
  target_id: string;
  details: Record<string, unknown>;
  created_at: string;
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
  accessMode: AccessMode;
  totalArticles: number;
  totalChunks: number;
  warnings: string[];
  previewChunks: PreviewChunk[];
}

const NORM_DEFAULTS: Record<
  Jurisdiction,
  { normType: string; rank: number; domain: LegalDomain }
> = {
  OHADA: { normType: "Acte uniforme OHADA", rank: 1, domain: "affaires" },
  TOGO: { normType: "Loi / Code national togolais", rank: 2, domain: "travail" },
  UEMOA: { normType: "Règlement / Directive UEMOA", rank: 1, domain: "affaires" },
  CEDEAO: {
    normType: "Acte additionnel / Protocole CEDEAO",
    rank: 1,
    domain: "autre",
  },
};

const TODAY_ISO = new Date().toISOString().slice(0, 10);

export function AdminCorpusStudio() {
  const [authLoading, setAuthLoading] = useState(true);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [accessDeniedMsg, setAccessDeniedMsg] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const [documents, setDocuments] = useState<IndexedDocumentSummary[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);

  // Formulaire document (`sources_documents`)
  const [inputMode, setInputMode] = useState<"file" | "text">("file");
  const [file, setFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState("");
  const [title, setTitle] = useState("");
  const [shortTitle, setShortTitle] = useState("");
  const [jurisdiction, setJurisdiction] = useState<Jurisdiction>("OHADA");
  const [domain, setDomain] = useState<LegalDomain>("affaires");
  const [corpusModule, setCorpusModule] = useState<CorpusModule>("legislation");
  const [normType, setNormType] = useState(NORM_DEFAULTS.OHADA.normType);
  const [hierarchyRank, setHierarchyRank] = useState(NORM_DEFAULTS.OHADA.rank);
  const [referenceNumber, setReferenceNumber] = useState("");
  const [adoptionDate, setAdoptionDate] = useState("");
  const [effectiveDate, setEffectiveDate] = useState("");
  const [status, setStatus] = useState<DocumentStatus>("en_vigueur");
  const [versionLabel, setVersionLabel] = useState("v1");
  const [accessMode, setAccessMode] = useState<AccessMode>("full_text");
  const [isActive, setIsActive] = useState(true);
  const [isTestFixture, setIsTestFixture] = useState(false);

  // F15 — Fiche du Registre des sources (obligatoire pour débloquer l'import)
  const [originName, setOriginName] = useState("");
  const [originUrl, setOriginUrl] = useState("");
  const [collectedAt, setCollectedAt] = useState(TODAY_ISO);
  const [acquisitionMode, setAcquisitionMode] =
    useState<AcquisitionMode>("domaine_public_officiel");
  const [rightsHolder, setRightsHolder] = useState("");
  const [usageTerms, setUsageTerms] = useState("");
  const [authorizationProof, setAuthorizationProof] = useState("");
  const [verifiedBy, setVerifiedBy] = useState("");
  const [verifiedAt, setVerifiedAt] = useState(TODAY_ISO);
  const [registerNotes, setRegisterNotes] = useState("");

  const [ingesting, setIngesting] = useState(false);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const isRegisterComplete =
    originName.trim().length >= 2 &&
    /^https?:\/\//i.test(originUrl.trim()) &&
    /^\d{4}-\d{2}-\d{2}$/.test(collectedAt) &&
    rightsHolder.trim().length >= 2 &&
    usageTerms.trim().length >= 5 &&
    authorizationProof.trim().length >= 3 &&
    verifiedBy.trim().length >= 2 &&
    /^\d{4}-\d{2}-\d{2}$/.test(verifiedAt);

  const verifyAndLoadData = useCallback(async (token: string) => {
    setDocsLoading(true);
    setAccessDeniedMsg(null);
    try {
      const [docsRes, auditRes] = await Promise.all([
        fetch("/api/admin/documents", {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch("/api/admin/audit", {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);

      const docsData = await docsRes.json();
      if (docsRes.status === 403) {
        setAccessDeniedMsg(docsData.error || "Accès refusé : rôle admin requis.");
        setAccessToken(null);
        return;
      }
      if (!docsRes.ok) {
        throw new Error(
          docsData.error || "Impossible de vérifier la session administrateur."
        );
      }

      setAccessToken(token);
      setAdminEmail(docsData.adminEmail ?? null);
      if (docsData.adminEmail && !verifiedBy) {
        setVerifiedBy(docsData.adminEmail);
      }
      setDocuments(docsData.documents ?? []);

      if (auditRes.ok) {
        const auditData = await auditRes.json();
        setAuditLogs(auditData.logs ?? []);
      }
    } catch (err) {
      setAccessDeniedMsg(
        err instanceof Error ? err.message : "Erreur de connexion admin."
      );
      setAccessToken(null);
    } finally {
      setDocsLoading(false);
      setAuthLoading(false);
    }
  }, [verifiedBy]);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    supabase.auth
      .getSession()
      .then(({ data }) => {
        const token = data.session?.access_token;
        if (token) {
          void verifyAndLoadData(token);
        } else {
          setAuthLoading(false);
        }
      })
      .catch(() => setAuthLoading(false));
  }, [verifyAndLoadData]);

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

      await verifyAndLoadData(data.session.access_token);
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
    setAuditLogs([]);
    setPreview(null);
    setAccessDeniedMsg(null);
  };

  const handleJurisdictionChange = (jur: Jurisdiction) => {
    setJurisdiction(jur);
    setNormType(NORM_DEFAULTS[jur].normType);
    setHierarchyRank(NORM_DEFAULTS[jur].rank);
    setDomain(NORM_DEFAULTS[jur].domain);
  };

  const handleModuleChange = (mod: CorpusModule) => {
    setCorpusModule(mod);
    if (mod === "jurisprudence") {
      // Prudence juridique Baolex (F14/F17) : la jurisprudence démarre en link_only par défaut
      setAccessMode("link_only");
      setNormType("Décision CCJA / Jurisprudence");
    } else {
      setNormType(NORM_DEFAULTS[jurisdiction].normType);
    }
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
      formData.append("domain", domain);
      formData.append("module", corpusModule);
      formData.append("normType", normType);
      formData.append("hierarchyRank", String(hierarchyRank));
      if (referenceNumber.trim()) {
        formData.append("referenceNumber", referenceNumber.trim());
      }
      if (adoptionDate.trim()) formData.append("adoptionDate", adoptionDate.trim());
      if (effectiveDate.trim()) {
        formData.append("effectiveDate", effectiveDate.trim());
      }
      formData.append("status", status);
      formData.append("versionLabel", versionLabel.trim() || "v1");
      formData.append("accessMode", accessMode);
      formData.append("isActive", String(isActive));
      formData.append("isTestFixture", String(isTestFixture));
      formData.append("dryRun", String(dryRun));

      // Champs obligatoires du Registre des sources (F15)
      formData.append("originName", originName);
      formData.append("originUrl", originUrl);
      formData.append("collectedAt", collectedAt);
      formData.append("acquisitionMode", acquisitionMode);
      formData.append("rightsHolder", rightsHolder);
      formData.append("usageTerms", usageTerms);
      formData.append("authorizationProof", authorizationProof);
      formData.append("verifiedBy", verifiedBy);
      formData.append("verifiedAt", verifiedAt);
      if (registerNotes.trim()) {
        formData.append("registerNotes", registerNotes.trim());
      }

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
          text: `Aperçu validé (Registre F15 complet) : ${data.totalArticles} unité(s) / ${data.totalChunks} passage(s). Contrôlez ci-dessous puis cliquez sur « Indexer dans Baolex ».`,
        });
      } else {
        setPreview(null);
        setFile(null);
        setRawText("");
        setTitle("");
        setShortTitle("");
        setReferenceNumber("");
        setFeedback({
          type: "success",
          text: `Document enregistré au registre des sources et indexé (${data.indexedChunks} passage(s), mode ${data.accessMode}).`,
        });
        await verifyAndLoadData(accessToken);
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

  const handleToggleActive = async (doc: IndexedDocumentSummary) => {
    if (!accessToken) return;
    setBusyDocId(doc.document_id);
    setFeedback(null);
    try {
      const nextActive = !doc.is_active;
      const res = await fetch(
        `/api/admin/documents/${encodeURIComponent(doc.document_id)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ isActive: nextActive }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erreur de mise à jour.");

      setFeedback({
        type: "success",
        text: nextActive
          ? `« ${doc.short_title} » réactivé dans l'index de recherche.`
          : `« ${doc.short_title} » désactivé (F17) : retiré de la recherche sans perte de données.`,
      });
      await verifyAndLoadData(accessToken);
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Erreur de mise à jour.",
      });
    } finally {
      setBusyDocId(null);
    }
  };

  const handleDeleteDocument = async (doc: IndexedDocumentSummary) => {
    if (!accessToken) return;
    const confirmed = window.confirm(
      `Supprimer définitivement « ${doc.document_title} » (${doc.article_count} passages + sa fiche du registre) ?`
    );
    if (!confirmed) return;

    setBusyDocId(doc.document_id);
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
      if (!res.ok) throw new Error(data.error || "Échec de la suppression.");

      setFeedback({
        type: "success",
        text: `Document supprimé (${data.deletedChunks} passage(s) retiré(s)).`,
      });
      await verifyAndLoadData(accessToken);
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Erreur de suppression.",
      });
    } finally {
      setBusyDocId(null);
    }
  };

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100">
        <div className="flex items-center gap-2 text-sm text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-emerald-700" />
          Vérification de la session administrateur Baolex…
        </div>
      </div>
    );
  }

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
              Retour à Baolex
            </Link>
          </div>

          <h1 className="mt-5 text-xl font-bold text-slate-900">
            Baolex Admin — Registre &amp; Corpus
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
            Accès strictement réservé aux administrateurs habilités à remplir le
            registre des sources (F15), importer les textes officiels et piloter
            les modules actifs (F17).
          </p>

          {accessDeniedMsg && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
              <div className="flex items-start gap-2">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">{accessDeniedMsg}</p>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-amber-800">
                    Attribuez{" "}
                    <code className="rounded bg-amber-100 px-1 py-0.5">
                      {`{"role": "admin"}`}
                    </code>{" "}
                    dans{" "}
                    <code className="rounded bg-amber-100 px-1 py-0.5">
                      auth.users.raw_app_meta_data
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
                Changer de compte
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
                E-mail administrateur
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="fondateur@baolex.tg"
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
              Se connecter à Baolex Admin
            </button>
          </form>
        </div>
      </div>
    );
  }

  const activePassagesCount = documents
    .filter((d) => d.is_active)
    .reduce((sum, d) => sum + Number(d.article_count), 0);

  return (
    <div className="min-h-screen bg-slate-100">
      <header className="border-b border-slate-200 bg-white px-4 py-3.5 sm:px-6">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white">
              <Scale className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-slate-900 sm:text-base">
                Baolex Admin — Corpus &amp; Registre des sources (F15 / F17)
              </h1>
              <p className="text-[11px] text-slate-500">
                <strong>{adminEmail}</strong> · {documents.length} document(s) ·{" "}
                {activePassagesCount} passage(s) actif(s)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Chat Baolex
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

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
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

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.2fr_0.8fr]">
          {/* Colonne 1 : Formulaire d'import + Registre des sources F15 */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-center gap-2">
              <Upload className="h-4 w-4 text-emerald-700" />
              <h2 className="text-base font-semibold text-slate-900">
                Importer un document contrôlé dans Baolex
              </h2>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Aucun robot ne collecte de site tiers. Chaque document doit être
              accompagné d&apos;une fiche complète du{" "}
              <strong>registre des sources (F15)</strong> avant toute indexation.
            </p>

            {/* Étape A : Source & Texte */}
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
                Fichier (.pdf, .txt, .md)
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
                Coller le texte ou la notice
              </button>
            </div>

            <div className="mt-4 space-y-5">
              {inputMode === "file" ? (
                <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center transition-colors hover:border-emerald-500 hover:bg-emerald-50/30">
                  <FileText className="h-6 w-6 text-slate-400" />
                  <span className="mt-2 text-xs font-semibold text-slate-700">
                    {file ? file.name : "Sélectionner un fichier juridique"}
                  </span>
                  <span className="mt-0.5 text-[11px] text-slate-500">
                    PDF texte, TXT ou Markdown · 15 Mo max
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
                <textarea
                  rows={5}
                  value={rawText}
                  onChange={(e) => {
                    setRawText(e.target.value);
                    setPreview(null);
                  }}
                  placeholder={
                    accessMode === "link_only"
                      ? "En mode link_only (F14), saisissez uniquement un court résumé descriptif (≤ 280 car.) sans copier le texte intégral…"
                      : "TITRE PREMIER : DISPOSITIONS GÉNÉRALES\n\nArticle premier : ..."
                  }
                  className="w-full rounded-xl border border-slate-300 p-3 font-mono text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              )}

              {/* Bloc 1 : Classification juridique */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  1. Qualification juridique &amp; Statut
                </h3>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700">
                      Intitulé officiel complet *
                    </label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Ex. : Acte uniforme révisé relatif au droit des sociétés commerciales (AUSCGIE)"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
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
                      placeholder="Ex. : AUSCGIE (OHADA)"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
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
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      {ALL_JURISDICTIONS.map((j) => (
                        <option key={j} value={j}>
                          {j}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Domaine MVP *
                    </label>
                    <select
                      value={domain}
                      onChange={(e) => setDomain(e.target.value as LegalDomain)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      <option value="affaires">Affaires (OHADA)</option>
                      <option value="travail">Droit du travail (Togo)</option>
                      <option value="autre">Autre domaine</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Module (F17) *
                    </label>
                    <select
                      value={corpusModule}
                      onChange={(e) =>
                        handleModuleChange(e.target.value as CorpusModule)
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      <option value="legislation">
                        Législation (Actes, Codes, Conventions)
                      </option>
                      <option value="jurisprudence">
                        Jurisprudence (CCJA — activable par document)
                      </option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Statut juridique *
                    </label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as DocumentStatus)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      <option value="en_vigueur">En vigueur</option>
                      <option value="modifie">Modifié</option>
                      <option value="abroge">Abrogé</option>
                      <option value="en_attente_verification">
                        En attente de vérification
                      </option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Mode d&apos;accès (F14) *
                    </label>
                    <select
                      value={accessMode}
                      onChange={(e) => setAccessMode(e.target.value as AccessMode)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      <option value="full_text">
                        Texte intégral autorisé (full_text)
                      </option>
                      <option value="link_only">
                        Renvoi par lien uniquement (link_only — sans stockage intégral)
                      </option>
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
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Référence / Version
                    </label>
                    <div className="mt-1 flex gap-2">
                      <input
                        type="text"
                        value={referenceNumber}
                        onChange={(e) => setReferenceNumber(e.target.value)}
                        placeholder="Loi n° 2021-012 / Arrêt n°…"
                        className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                      />
                      <input
                        type="text"
                        value={versionLabel}
                        onChange={(e) => setVersionLabel(e.target.value)}
                        placeholder="v1"
                        className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Date d&apos;adoption
                    </label>
                    <input
                      type="date"
                      value={adoptionDate}
                      onChange={(e) => setAdoptionDate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Date d&apos;entrée en vigueur
                    </label>
                    <input
                      type="date"
                      value={effectiveDate}
                      onChange={(e) => setEffectiveDate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* Bloc 2 : F15 — Registre des sources OBLIGATOIRE */}
              <div
                className={`rounded-xl border p-4 ${
                  isRegisterComplete
                    ? "border-emerald-300 bg-emerald-50/40"
                    : "border-amber-300 bg-amber-50/40"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <FileCheck2
                      className={`h-4 w-4 ${
                        isRegisterComplete ? "text-emerald-700" : "text-amber-700"
                      }`}
                    />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      2. Fiche du Registre des sources (Obligatoire — F15)
                    </h3>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      isRegisterComplete
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-amber-100 text-amber-900"
                    }`}
                  >
                    {isRegisterComplete ? "Fiche complète" : "Import bloqué (incomplète)"}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Origine de la source *
                    </label>
                    <input
                      type="text"
                      value={originName}
                      onChange={(e) => setOriginName(e.target.value)}
                      placeholder="Ex. : Secrétariat Permanent OHADA / JO Togo"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      URL d&apos;origine officielle *
                    </label>
                    <input
                      type="url"
                      value={originUrl}
                      onChange={(e) => setOriginUrl(e.target.value)}
                      placeholder="https://www.ohada.org/..."
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Mode d&apos;obtention *
                    </label>
                    <select
                      value={acquisitionMode}
                      onChange={(e) =>
                        setAcquisitionMode(e.target.value as AcquisitionMode)
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      <option value="domaine_public_officiel">
                        Texte officiel public (Journal Officiel / OHADA)
                      </option>
                      <option value="manuel">Téléchargement manuel unitaire</option>
                      <option value="accord_ecrit">Accord écrit du titulaire</option>
                      <option value="licence">Licence / Export autorisé</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Date de collecte *
                    </label>
                    <input
                      type="date"
                      value={collectedAt}
                      onChange={(e) => setCollectedAt(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Titulaire des droits *
                    </label>
                    <input
                      type="text"
                      value={rightsHolder}
                      onChange={(e) => setRightsHolder(e.target.value)}
                      placeholder="Ex. : OHADA / République togolaise / UNIDA"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Preuve d&apos;autorisation *
                    </label>
                    <input
                      type="text"
                      value={authorizationProof}
                      onChange={(e) => setAuthorizationProof(e.target.value)}
                      placeholder="Ex. : Acte législatif officiel / Courrier UNIDA #..."
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700">
                      Conditions d&apos;usage *
                    </label>
                    <input
                      type="text"
                      value={usageTerms}
                      onChange={(e) => setUsageTerms(e.target.value)}
                      placeholder="Ex. : Diffusion libre avec mention de la source officielle ; ou renvoi lien uniquement"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Vérifié par *
                    </label>
                    <input
                      type="text"
                      value={verifiedBy}
                      onChange={(e) => setVerifiedBy(e.target.value)}
                      placeholder="Nom ou email du responsable"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Date de vérification *
                    </label>
                    <input
                      type="date"
                      value={verifiedAt}
                      onChange={(e) => setVerifiedAt(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700">
                      Notes juridiques / commentaires (optionnel)
                    </label>
                    <input
                      type="text"
                      value={registerNotes}
                      onChange={(e) => setRegisterNotes(e.target.value)}
                      placeholder="Ex. : Version consolidée avec révision de décembre 2010"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-4 text-xs text-slate-600">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-700"
                  />
                  Activer immédiatement dans la recherche publique (F17)
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={isTestFixture}
                    onChange={(e) => setIsTestFixture(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-700"
                  />
                  Test interne uniquement (exclu du public)
                </label>
              </div>

              <div className="flex flex-wrap gap-3 pt-1">
                <button
                  type="button"
                  disabled={ingesting || !title.trim() || !isRegisterComplete}
                  onClick={() => void runIngestion(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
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
                  disabled={ingesting || !title.trim() || !isRegisterComplete}
                  onClick={() => void runIngestion(false)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                >
                  {ingesting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Database className="h-4 w-4" />
                  )}
                  2. Enregistrer au registre &amp; Indexer
                </button>
              </div>
            </div>

            {preview && (
              <div className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-emerald-900">
                    Aperçu ({preview.totalArticles} unité(s) / {preview.totalChunks}{" "}
                    passage(s) · mode {preview.accessMode})
                  </h3>
                  <span className="font-mono text-[11px] text-emerald-800">
                    {preview.documentId}
                  </span>
                </div>
                {preview.warnings.length > 0 && (
                  <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                    {preview.warnings.join(" ")}
                  </p>
                )}
                <div className="mt-3 max-h-64 space-y-2 overflow-y-auto pr-1">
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
                </div>
              </div>
            )}
          </section>

          {/* Colonne 2 : Inventaire F17 + Journal d'audit Section 14 */}
          <div className="space-y-6">
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-emerald-700" />
                  <h2 className="text-base font-semibold text-slate-900">
                    Corpus &amp; Modules activables (F17)
                  </h2>
                </div>
                {docsLoading && (
                  <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                )}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Activez ou désactivez chaque document individuellement (ex.
                jurisprudence CCJA) sans supprimer son historique ni sa fiche de
                droits.
              </p>

              <div className="mt-4 space-y-3">
                {documents.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
                    Aucun document enregistré. Remplissez la fiche F15 ci-contre
                    pour importer votre premier Acte uniforme OHADA ou Code du
                    travail togolais.
                  </div>
                ) : (
                  documents.map((doc) => (
                    <div
                      key={doc.document_id}
                      className={`rounded-xl border p-3.5 transition-colors ${
                        doc.is_active
                          ? "border-slate-200 bg-white"
                          : "border-slate-200 bg-slate-50/80 opacity-75"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <JurisdictionBadge
                            jurisdiction={doc.jurisdiction}
                            compact
                          />
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                            {doc.module}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              doc.access_mode === "link_only"
                                ? "bg-sky-100 text-sky-900"
                                : "bg-emerald-50 text-emerald-800"
                            }`}
                          >
                            {doc.access_mode === "link_only" ? (
                              <span className="inline-flex items-center gap-0.5">
                                <Link2 className="h-2.5 w-2.5" />
                                link_only
                              </span>
                            ) : (
                              "full_text"
                            )}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                            {doc.article_count} passages
                          </span>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busyDocId === doc.document_id}
                            onClick={() => void handleToggleActive(doc)}
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition-colors ${
                              doc.is_active
                                ? "bg-emerald-100 text-emerald-900 hover:bg-emerald-200"
                                : "bg-slate-200 text-slate-700 hover:bg-slate-300"
                            }`}
                            title={
                              doc.is_active
                                ? "Désactiver ce document de la recherche (F17)"
                                : "Réactiver ce document dans la recherche (F17)"
                            }
                          >
                            <Power className="h-3 w-3" />
                            {doc.is_active ? "Actif" : "Inactif"}
                          </button>

                          <button
                            type="button"
                            disabled={busyDocId === doc.document_id}
                            onClick={() => void handleDeleteDocument(doc)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                            title="Supprimer définitivement"
                          >
                            {busyDocId === doc.document_id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      <h3 className="mt-2 text-xs font-semibold text-slate-900">
                        {doc.document_title}
                      </h3>
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                        <span>Statut : {doc.status}</span>
                        {doc.effective_date && (
                          <span>Entrée en vigueur : {doc.effective_date}</span>
                        )}
                        {doc.origin_name && <span>Origine : {doc.origin_name}</span>}
                        {doc.verified_by && <span>Vérifié : {doc.verified_by}</span>}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* Journal d'audit administrateur (Section 14) */}
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex items-center gap-2">
                <ClipboardList className="h-4 w-4 text-slate-700" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Journal d&apos;audit administrateur
                </h2>
              </div>
              <div className="mt-3 max-h-56 space-y-2 overflow-y-auto">
                {auditLogs.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Aucune action enregistrée pour le moment.
                  </p>
                ) : (
                  auditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800">
                          {log.action}
                        </span>
                        <span className="text-slate-400">
                          {new Date(log.created_at).toLocaleString("fr-FR")}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-slate-600">
                        {log.actor_email} → <code>{log.target_id}</code>
                      </p>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
