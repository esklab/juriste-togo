"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Loader2,
  LogOut,
  Save,
  Trash2,
  User,
} from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

interface AccountPayload {
  user: { id: string; email: string; role: string };
  profile: { full_name: string; country: string; profession: string };
  quota: {
    planCode: string;
    planName: string;
    usedToday: number;
    dailyLimit: number;
    docChecksUsedToday: number;
    docChecksDailyLimit: number;
    canExportPdf: boolean;
  };
}

export function AccountPanel() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [account, setAccount] = useState<AccountPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const [fullName, setFullName] = useState("");
  const [country, setCountry] = useState("Togo");
  const [profession, setProfession] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    supabase.auth.getSession().then(async ({ data }) => {
      const jwt = data.session?.access_token;
      if (!jwt) {
        router.push("/connexion");
        return;
      }
      setToken(jwt);
      try {
        const res = await fetch("/api/account", {
          headers: { Authorization: `Bearer ${jwt}` },
        });
        if (!res.ok) throw new Error("Impossible de charger votre compte.");
        const payload = (await res.json()) as AccountPayload;
        setAccount(payload);
        setFullName(payload.profile.full_name ?? "");
        setCountry(payload.profile.country ?? "Togo");
        setProfession(payload.profile.profession ?? "");
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Erreur de chargement.");
      } finally {
        setLoading(false);
      }
    });
  }, [router]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSaving(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await fetch("/api/account", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ fullName, country, profession }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erreur de sauvegarde.");
      setMsg("Profil mis à jour avec succès.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Erreur.");
    } finally {
      setSaving(false);
    }
  };

  const handleSignOut = async () => {
    const supabase = getSupabaseBrowserClient();
    await supabase.auth.signOut();
    router.push("/");
  };

  const handleDeleteAccount = async () => {
    if (!token) return;
    const confirmed = window.confirm(
      "Confirmez-vous la suppression définitive de votre compte et de l'ensemble de vos conversations ? Cette action est irréversible."
    );
    if (!confirmed) return;

    setDeleting(true);
    setErr(null);
    try {
      const res = await fetch("/api/account", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Suppression impossible.");
      const supabase = getSupabaseBrowserClient();
      await supabase.auth.signOut();
      router.push("/");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Erreur.");
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100">
        <Loader2 className="h-5 w-5 animate-spin text-emerald-700" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 px-4 py-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="h-4 w-4" />
            Retour au Chat Baolex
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

        {/* Plan & Quota du jour */}
        {account && (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                  Plan actif : {account.quota.planName}
                </p>
                <h1 className="mt-1 text-lg font-bold text-slate-900">
                  {account.user.email}
                </h1>
              </div>
              <Link
                href="/tarifs"
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <CreditCard className="h-3.5 w-3.5" />
                Voir les plans &amp; tarifs
              </Link>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-xl bg-slate-50 p-3.5">
                <p className="text-[11px] text-slate-500">Questions aujourd&apos;hui</p>
                <p className="mt-1 text-lg font-bold text-slate-900">
                  {account.quota.usedToday} / {account.quota.dailyLimit}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 p-3.5">
                <p className="text-[11px] text-slate-500">Vérifications docs / jour</p>
                <p className="mt-1 text-lg font-bold text-slate-900">
                  {account.quota.docChecksUsedToday} /{" "}
                  {account.quota.docChecksDailyLimit}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 p-3.5">
                <p className="text-[11px] text-slate-500">Export PDF sourcé (F13)</p>
                <p className="mt-1 text-sm font-bold text-slate-900">
                  {account.quota.canExportPdf ? "Inclus" : "Plan Étudiant / Pro"}
                </p>
              </div>
            </div>
          </section>
        )}

        {/* Profil */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2">
            <User className="h-4 w-4 text-emerald-700" />
            <h2 className="text-base font-semibold text-slate-900">
              Informations de profil
            </h2>
          </div>

          {msg && (
            <div className="mt-3 flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              <CheckCircle2 className="h-4 w-4" />
              {msg}
            </div>
          )}
          {err && (
            <div className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-800">
              {err}
            </div>
          )}

          <form onSubmit={handleSave} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700">
                Nom complet
              </label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Pays
              </label>
              <input
                type="text"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Profession / Statut
              </label>
              <input
                type="text"
                value={profession}
                onChange={(e) => setProfession(e.target.value)}
                placeholder="Avocat, Juriste, RH, Étudiant, Dirigeant…"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                {saving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                Enregistrer les modifications
              </button>
            </div>
          </form>
        </section>

        {/* Suppression du compte et des données (Section 13 & 14) */}
        <section className="rounded-2xl border border-red-200 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2 text-red-700">
            <AlertTriangle className="h-4 w-4" />
            <h2 className="text-sm font-semibold">
              Suppression du compte et des données personnelles
            </h2>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            Conformément à la loi togolaise sur la protection des données
            personnelles, vous pouvez supprimer définitivement votre compte ainsi
            que tout votre historique de conversations et de citations.
          </p>
          <button
            type="button"
            disabled={deleting}
            onClick={() => void handleDeleteAccount()}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-red-300 bg-red-50 px-4 py-2 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50"
          >
            {deleting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Trash2 className="h-4 w-4" />
            )}
            Supprimer définitivement mon compte
          </button>
        </section>
      </div>
    </div>
  );
}
