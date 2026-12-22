import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export const metadata: Metadata = {
  title: "Mentions légales, CGU & Confidentialité — Baolex",
  description:
    "Conditions d'utilisation, politique de confidentialité et avertissement juridique de Baolex.",
};

export default function MentionsLegalesPage() {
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

        <article className="space-y-6 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm text-sm leading-relaxed text-slate-700">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              Conditions d&apos;utilisation &amp; Confidentialité
            </h1>
            <p className="mt-1 text-xs text-slate-500">
              Baolex — Version 1.0 · Décembre 2026
            </p>
          </div>

          <section>
            <h2 className="text-base font-semibold text-slate-900">
              1. Avertissement juridique (F10)
            </h2>
            <p className="mt-1.5">
              Baolex est un outil d&apos;aide à la recherche documentaire en droit
              OHADA et droit togolais. Les réponses générées, même sourcées, ne
              constituent pas une consultation juridique personnalisée et ne
              remplacent en aucun cas un avocat inscrit au Barreau du Togo ou un
              conseil juridique habilité.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-slate-900">
              2. Protection des données personnelles (Loi togolaise)
            </h2>
            <p className="mt-1.5">
              Les données de compte (adresse e-mail, profil, historique de
              conversations) sont chiffrées en transit (HTTPS) et isolées par
              utilisateur dans notre base de données (Row Level Security). Aucune
              conversation ni aucun document envoyé dans le module de vérification
              n&apos;est utilisé pour entraîner un modèle d&apos;intelligence
              artificielle.
            </p>
            <p className="mt-2">
              Vous pouvez exercer votre droit d&apos;accès, de rectification et de
              suppression définitive directement depuis votre page{" "}
              <Link href="/compte" className="font-semibold text-emerald-700 underline">
                Mon compte
              </Link>{" "}
              ou en écrivant à{" "}
              <a href="mailto:privacy@baolex.tg" className="underline">
                privacy@baolex.tg
              </a>
              .
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-slate-900">
              3. Traitement éphémère des documents vérifiés (F16)
            </h2>
            <p className="mt-1.5">
              Les contrats de travail, lettres de licenciement ou statuts importés
              sur <code>/verifier</code> sont analysés uniquement en mémoire vive
              pendant la durée de la requête. Ils ne sont ni stockés sur disque ni
              enregistrés dans la base de données.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-slate-900">
              4. Propriété intellectuelle &amp; Sources
            </h2>
            <p className="mt-1.5">
              Tous les textes intégrés au corpus sont consignés dans un registre
              interne des sources. Pour les contenus dont la reproduction intégrale
              n&apos;est pas autorisée, Baolex affiche uniquement la référence et
              un lien vers la page d&apos;origine.
            </p>
          </section>
        </article>
      </div>
    </div>
  );
}
