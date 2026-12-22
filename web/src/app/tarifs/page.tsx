import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Check, Scale, Smartphone } from "lucide-react";
import { getSupabaseServerClient } from "@/lib/supabase";

export const metadata: Metadata = {
  title: "Tarifs & Plans — Baolex",
  description:
    "Découvrez les plans Baolex (Gratuit, Étudiant, Pro) pour la recherche juridique sourcée OHADA et Togo.",
};

export const dynamic = "force-dynamic";

interface PlanRow {
  code: string;
  name: string;
  description: string;
  price_fcfa: number;
  daily_question_limit: number;
  daily_doc_check_limit: number;
  can_export_pdf: boolean;
  features: string[];
}

export default async function TarifsPage() {
  let plans: PlanRow[] = [];
  try {
    const supabase = getSupabaseServerClient();
    const { data } = await supabase
      .from("plans")
      .select(
        "code, name, description, price_fcfa, daily_question_limit, daily_doc_check_limit, can_export_pdf, features"
      )
      .eq("is_active", true)
      .order("sort_order", { ascending: true });
    plans = (data ?? []) as PlanRow[];
  } catch {
    plans = [];
  }

  return (
    <div className="min-h-screen bg-slate-100 px-4 py-10">
      <div className="mx-auto max-w-5xl">
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="h-4 w-4" />
            Retour à Baolex
          </Link>
          <div className="flex items-center gap-3 text-xs">
            <Link href="/a-propos" className="text-slate-600 hover:text-slate-900">
              À propos
            </Link>
            <Link
              href="/mentions-legales"
              className="text-slate-600 hover:text-slate-900"
            >
              Mentions légales
            </Link>
          </div>
        </div>

        <div className="mt-8 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-800 text-white">
            <Scale className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-3xl font-bold tracking-tight text-slate-900">
            Des plans transparents en FCFA
          </h1>
          <p className="mx-auto mt-2 max-w-2xl text-sm text-slate-600">
            Commencez gratuitement (5 questions/jour), puis évoluez selon vos
            besoins en droit OHADA et droit du travail togolais. Paiement par
            Mobile Money (TMoney / Flooz) et carte bancaire.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
          {plans.map((plan) => {
            const isHighlighted = plan.code === "pro";
            return (
              <div
                key={plan.code}
                className={`flex flex-col rounded-2xl border bg-white p-6 shadow-sm ${
                  isHighlighted
                    ? "border-emerald-600 ring-2 ring-emerald-600/20"
                    : "border-slate-200"
                }`}
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">
                    {plan.name}
                  </h2>
                  {isHighlighted && (
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold text-emerald-900">
                      Recommandé
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-xs text-slate-500">{plan.description}</p>

                <div className="mt-5">
                  <span className="text-3xl font-extrabold text-slate-900">
                    {plan.price_fcfa.toLocaleString("fr-FR")} FCFA
                  </span>
                  {plan.price_fcfa > 0 && (
                    <span className="text-xs text-slate-500"> / mois</span>
                  )}
                </div>

                <ul className="mt-6 flex-1 space-y-2.5 text-xs text-slate-700">
                  {(Array.isArray(plan.features) ? plan.features : []).map(
                    (feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                        <span>{feat}</span>
                      </li>
                    )
                  )}
                </ul>

                <Link
                  href={plan.price_fcfa === 0 ? "/connexion" : "/compte"}
                  className={`mt-6 inline-flex items-center justify-center rounded-xl px-4 py-2.5 text-xs font-semibold transition-colors ${
                    isHighlighted
                      ? "bg-emerald-700 text-white hover:bg-emerald-800"
                      : "bg-slate-900 text-white hover:bg-slate-800"
                  }`}
                >
                  {plan.price_fcfa === 0
                    ? "Commencer gratuitement"
                    : "Activer ce plan (Mobile Money / Carte)"}
                </Link>
              </div>
            );
          })}
        </div>

        <div className="mt-8 flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
          <Smartphone className="h-4 w-4 text-emerald-700" />
          <span>
            Paiement Mobile Money (TMoney, Flooz) &amp; cartes bancaires avec
            activation automatique par webhook sécurisé (Lot 4).
          </span>
        </div>
      </div>
    </div>
  );
}
