import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, BookCheck, Scale, ShieldCheck } from "lucide-react";

export const metadata: Metadata = {
  title: "À propos — Baolex",
  description:
    "Découvrez la mission, la méthodologie anti-hallucination et le registre des sources de Baolex.",
};

export default function AProposPage() {
  return (
    <div className="min-h-screen bg-slate-100 px-4 py-10">
      <div className="mx-auto max-w-3xl space-y-6">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          Retour à Baolex
        </Link>

        <article className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-800 text-white">
              <Scale className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-900">
                À propos de Baolex
              </h1>
              <p className="text-xs text-slate-500">
                Plateforme d&apos;IA juridique spécialisée OHADA &amp; Droit togolais
              </p>
            </div>
          </div>

          <div className="mt-6 space-y-4 text-sm leading-relaxed text-slate-700">
            <p>
              <strong>Baolex</strong> aide les professionnels du droit,
              entreprises, responsables RH et étudiants à retrouver rapidement les
              dispositions exactes du <strong>droit des affaires OHADA</strong> et
              du <strong>droit positif togolais</strong> (notamment le Code du
              travail et la convention collective interprofessionnelle).
            </p>

            <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center gap-2 font-semibold text-slate-900">
                  <ShieldCheck className="h-4 w-4 text-emerald-700" />
                  Zéro hallucination assumée
                </div>
                <p className="mt-1.5 text-xs text-slate-600">
                  Chaque réponse s&apos;appuie exclusivement sur des passages
                  vérifiés du corpus. Sans texte pertinent, Baolex refuse
                  d&apos;inventer ou d&apos;importer du droit étranger.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center gap-2 font-semibold text-slate-900">
                  <BookCheck className="h-4 w-4 text-emerald-700" />
                  Registre des sources traçable
                </div>
                <p className="mt-1.5 text-xs text-slate-600">
                  Aucun robot ne collecte de site tiers. Chaque texte importé
                  dispose d&apos;une fiche de droits, d&apos;une date d&apos;entrée
                  en vigueur et d&apos;un statut (en vigueur, modifié, abrogé).
                </p>
              </div>
            </div>

            <p className="pt-2 text-xs text-slate-500">
              Contact :{" "}
              <a href="mailto:contact@baolex.tg" className="font-semibold underline">
                contact@baolex.tg
              </a>
            </p>
          </div>
        </article>
      </div>
    </div>
  );
}
