import type { LegalSourceArticle } from "./types";

/**
 * Formate une réponse sourcée en texte propre prêt à être collé dans un e-mail ou un document Word (F13).
 */
export function formatSourcedAnswerForCopy(
  question: string,
  answer: string,
  sources: LegalSourceArticle[],
  citedTags: string[]
): string {
  const citedSet = new Set(citedTags);
  const relevantSources =
    citedSet.size > 0
      ? sources.filter((s) => citedSet.has(s.sourceTag))
      : sources;

  const sourcesList = relevantSources
    .map((s) => {
      const link = s.originUrl ?? s.sourceUrl;
      return `- [${s.sourceTag}] ${s.citation} (Statut : ${s.status})${
        link ? ` — ${link}` : ""
      }`;
    })
    .join("\n");

  return [
    `BAOLEX — RECHERCHE JURIDIQUE SOURCÉE (OHADA & TOGO)`,
    `Date : ${new Date().toLocaleDateString("fr-FR")}`,
    "",
    `QUESTION :`,
    question,
    "",
    `RÉPONSE :`,
    answer,
    "",
    sourcesList ? `SOURCES CITÉES :\n${sourcesList}` : "",
    "",
    `Avertissement : outil d'aide à la recherche juridique — ne remplace pas un avocat.`,
  ]
    .filter(Boolean)
    .join("\n");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * F13 : Génère une fiche PDF juridique propre via impression native du navigateur
 * (0 dépendance lourde côté client, garde le poids de page mobile < 200 Ko).
 */
export function exportSourcedAnswerToPdf(
  question: string,
  answer: string,
  sources: LegalSourceArticle[],
  citedTags: string[]
): void {
  const win = window.open("", "_blank", "width=850,height=900");
  if (!win) return;

  const citedSet = new Set(citedTags);
  const relevantSources =
    citedSet.size > 0
      ? sources.filter((s) => citedSet.has(s.sourceTag))
      : sources;

  const sourcesHtml = relevantSources
    .map((s) => {
      const body =
        s.accessMode === "link_only"
          ? `<em>Renvoi externe uniquement (F14) :</em> ${escapeHtml(s.content)}`
          : escapeHtml(s.content);
      return `<div class="src">
        <div class="src-head"><strong>[${escapeHtml(s.sourceTag)}] ${escapeHtml(
          s.citation
        )}</strong> — <span>Statut : ${escapeHtml(s.status)}</span></div>
        <div class="src-body">${body.replace(/\n/g, "<br/>")}</div>
      </div>`;
    })
    .join("");

  const html = `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <title>Baolex — Note juridique sourcée</title>
  <style>
    body { font-family: Georgia, "Times New Roman", serif; color: #0f172a; margin: 36px; line-height: 1.55; font-size: 13px; }
    .header { border-bottom: 2px solid #065f46; padding-bottom: 12px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: baseline; }
    .brand { font-family: system-ui, sans-serif; font-size: 18px; font-weight: 800; color: #065f46; }
    .meta { font-family: system-ui, sans-serif; font-size: 11px; color: #475569; }
    h2 { font-family: system-ui, sans-serif; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: #065f46; margin-top: 22px; }
    .question { background: #f8fafc; border-left: 3px solid #0f172a; padding: 10px 14px; font-weight: 600; }
    .answer { white-space: pre-line; margin-top: 8px; }
    .src { border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; margin-top: 10px; page-break-inside: avoid; }
    .src-head { font-family: system-ui, sans-serif; font-size: 11px; color: #0f172a; margin-bottom: 6px; }
    .src-body { font-size: 12px; color: #334155; }
    .disclaimer { margin-top: 28px; border-top: 1px solid #cbd5e1; padding-top: 10px; font-family: system-ui, sans-serif; font-size: 10px; color: #64748b; }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand">BAOLEX — Recherche juridique sourcée</div>
    <div class="meta">OHADA &amp; Droit togolais · ${new Date().toLocaleDateString("fr-FR")}</div>
  </div>
  <h2>Question posée</h2>
  <div class="question">${escapeHtml(question)}</div>
  <h2>Réponse documentée</h2>
  <div class="answer">${escapeHtml(answer)}</div>
  ${relevantSources.length > 0 ? `<h2>Annexe — Passages officiels cités</h2>${sourcesHtml}` : ""}
  <div class="disclaimer">
    Avertissement (F10) : Ce document généré par Baolex est une aide à la recherche juridique à partir du corpus contrôlé. Il ne constitue pas une consultation juridique et ne remplace pas un avocat.
  </div>
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
}
