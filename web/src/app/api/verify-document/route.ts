import { NextResponse } from "next/server";
import { z } from "zod";
import { getOptionalAuthUser } from "@/lib/auth-user";
import { generateGroundedAnswerWithUsage } from "@/lib/llm/provider";
import { validateCitationIntegrity } from "@/lib/prompts";
import { checkUserQuota, recordVisitorUsage } from "@/lib/quotas";
import { retrieveLegalSources } from "@/lib/rag";
import { getSupabaseAdminClient } from "@/lib/supabase";
import type { LegalDomain, LegalSourceArticle } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 Mo
const MAX_DOC_CHARS = 25000;

const docTypeSchema = z.enum([
  "contrat_travail",
  "lettre_licenciement",
  "statuts_societe",
]);

type VerifiedDocType = z.infer<typeof docTypeSchema>;

const DOC_TYPE_CONFIG: Record<
  VerifiedDocType,
  {
    label: string;
    domain: LegalDomain;
    retrievalQuery: string;
    checklistFocus: string;
  }
> = {
  contrat_travail: {
    label: "Contrat de travail (Togo)",
    domain: "travail",
    retrievalQuery:
      "contrat de travail écrit durée déterminée indéterminée période d'essai rémunération preuve renouvellement Code du travail Togo",
    checklistFocus:
      "forme écrite (CDD/essai), durée et renouvellement de la période d'essai, durée du contrat, fonction, rémunération, clauses abusives ou contraires au Code du travail togolais",
  },
  lettre_licenciement: {
    label: "Lettre de licenciement (Togo)",
    domain: "travail",
    retrievalQuery:
      "licenciement motif préavis procédure rupture contrat de travail indemnité Code du travail Togo",
    checklistFocus:
      "énonciation du motif réel et sérieux, respect du préavis, entretien préalable ou formalités légales, droits et indemnités mentionnés",
  },
  statuts_societe: {
    label: "Statuts de société (OHADA)",
    domain: "affaires",
    retrievalQuery:
      "statuts société commerciale SARL SA SAS dénomination objet social siège social capital social apports durée gérance RCCM Acte uniforme OHADA AUSCGIE",
    checklistFocus:
      "mentions obligatoires des statuts OHADA (forme, dénomination, objet, siège, durée, apports, capital social, gérance/administration, immatriculation RCCM)",
  },
};

async function extractEphemeralText(
  file: File | null,
  rawText: string
): Promise<{ text: string; fileName: string }> {
  if (file && file.size > 0) {
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new Error("Le document dépasse la limite autorisée de 10 Mo.");
    }
    const lower = file.name.toLowerCase();

    if (lower.endsWith(".txt") || lower.endsWith(".md")) {
      return { text: await file.text(), fileName: file.name };
    }

    if (lower.endsWith(".pdf")) {
      const { extractText } = await import("unpdf");
      const buffer = await file.arrayBuffer();
      const result = await extractText(new Uint8Array(buffer), { mergePages: true });
      const text = Array.isArray(result.text)
        ? result.text.join("\n\n")
        : String(result.text ?? "");
      return { text, fileName: file.name };
    }

    if (lower.endsWith(".docx")) {
      const mammoth = await import("mammoth");
      const buffer = Buffer.from(await file.arrayBuffer());
      const result = await mammoth.extractRawText({ buffer });
      return { text: result.value ?? "", fileName: file.name };
    }

    throw new Error(
      "Format non supporté pour F16. Utilisez un fichier PDF (.pdf), Word (.docx) ou texte (.txt)."
    );
  }

  if (rawText.trim().length > 0) {
    return { text: rawText.trim(), fileName: "texte-colle.txt" };
  }

  throw new Error(
    "Veuillez importer un document (.pdf, .docx, .txt) ou coller le texte à vérifier."
  );
}

function buildDocumentAuditPrompt(
  docType: VerifiedDocType,
  docText: string,
  sources: LegalSourceArticle[]
): string {
  const cfg = DOC_TYPE_CONFIG[docType];
  const formattedSources = sources
    .map(
      (s) =>
        `<SOURCE id="${s.sourceTag}">\nCITATION: ${s.citation}\nSTATUT: ${s.status}\nMODE_ACCES: ${s.accessMode}\nTEXTE:\n${s.content}\n</SOURCE>`
    )
    .join("\n\n");

  return `Tu es Baolex. Effectue une vérification juridique simple et structurée du document utilisateur ci-dessous (${cfg.label}) UNIQUEMENT à partir des articles officiels présents dans <ARTICLES_OFFICIELS>.

RÈGLES STRICTES :
- N'invoque JAMAIS le droit français ou un article absent de <ARTICLES_OFFICIELS>.
- Pour chaque clause à risque ou point manquant, cite obligatoirement la référence exacte et le tag [S1], [S2], etc.
- Points prioritaires à contrôler : ${cfg.checklistFocus}.
- Réponds STRICTEMENT en JSON valide (sans bloc markdown autour) respectant ce schéma exact :
{
  "summary": "Synthèse claire en 2 à 4 phrases (avec marqueurs [S1]…)",
  "riskyClauses": [
    {
      "severity": "high" | "medium" | "low",
      "clauseExcerpt": "Extrait court ou intitulé de la clause concernée",
      "issue": "Explication concise du risque juridique identifié",
      "legalBasis": "Référence exacte + [S#]",
      "sourceTag": "S1"
    }
  ],
  "missingPoints": [
    {
      "item": "Mention ou clause manquante",
      "explanation": "Pourquoi ce point est important au regard du texte cité",
      "legalBasis": "Référence exacte + [S#]",
      "sourceTag": "S1"
    }
  ]
}

<ARTICLES_OFFICIELS>
${formattedSources}
</ARTICLES_OFFICIELS>

<DOCUMENT_UTILISATEUR_EPHEMERE>
${docText.slice(0, MAX_DOC_CHARS)}
</DOCUMENT_UTILISATEUR_EPHEMERE>`;
}

/**
 * POST /api/verify-document (F16)
 * Traitement 100 % éphémère en mémoire : le document n'est ni conservé en base/stockage
 * ni utilisé pour entraîner un modèle.
 */
export async function POST(request: Request) {
  const startedAt = Date.now();
  const user = await getOptionalAuthUser(request);

  // Vérification du quota quotidien F8
  const quota = await checkUserQuota(request, user, "doc_check");
  if (!quota.allowed) {
    return NextResponse.json(
      {
        error: quota.reason,
        quota,
        upgradeUrl: "/tarifs",
      },
      { status: 429 }
    );
  }

  try {
    const form = await request.formData();
    const parsedType = docTypeSchema.safeParse(String(form.get("documentType") ?? ""));
    if (!parsedType.success) {
      return NextResponse.json(
        { error: "Type de document invalide (contrat_travail, lettre_licenciement ou statuts_societe)." },
        { status: 400 }
      );
    }

    const fileEntry = form.get("file");
    const file = fileEntry instanceof File ? fileEntry : null;
    const rawText = String(form.get("rawText") ?? "");

    const { text, fileName } = await extractEphemeralText(file, rawText);
    if (text.trim().length < 40) {
      return NextResponse.json(
        {
          error:
            "Le texte extrait est trop court (< 40 caractères). S'il s'agit d'un PDF scanné (image), copiez-collez le texte ou utilisez un PDF numérique.",
        },
        { status: 422 }
      );
    }

    const docType = parsedType.data;
    const cfg = DOC_TYPE_CONFIG[docType];

    // 1. Récupération RAG ciblée sur le domaine et les premiers paragraphes du document
    const combinedQuery = `${cfg.retrievalQuery} ${text.slice(0, 600)}`;
    const sources = await retrieveLegalSources({
      question: combinedQuery,
      domains: [cfg.domain],
      matchCount: 8,
    });

    if (sources.length === 0) {
      return NextResponse.json({
        documentType: docType,
        fileName,
        retained: false,
        grounded: false,
        summary:
          "Aucun article pertinent n'est actuellement indexé dans le corpus Baolex pour vérifier ce type de document avec certitude. Importez d'abord les textes officiels correspondants (Actes uniformes OHADA ou Code du travail togolais) dans l'espace Admin.",
        riskyClauses: [],
        missingPoints: [],
        sources: [],
        citedSourceTags: [],
        disclaimer:
          "Vérification éphémère (document non conservé). Aide à la recherche uniquement — ne remplace pas un avocat.",
        meta: {
          latencyMs: Date.now() - startedAt,
          estimatedCostFcfa: 0,
        },
      });
    }

    // 2. Analyse sourcée via la couche LLM
    const prompt = buildDocumentAuditPrompt(docType, text, sources);
    const generated = await generateGroundedAnswerWithUsage(prompt, "standard");

    // 3. Parsing JSON sécurisé + contrôle d'intégrité des citations
    const cleanedJson = generated.fullText
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();

    let parsedAudit: {
      summary?: string;
      riskyClauses?: Array<{
        severity?: string;
        clauseExcerpt?: string;
        issue?: string;
        legalBasis?: string;
        sourceTag?: string;
      }>;
      missingPoints?: Array<{
        item?: string;
        explanation?: string;
        legalBasis?: string;
        sourceTag?: string;
      }>;
    } = {};

    try {
      parsedAudit = JSON.parse(cleanedJson);
    } catch {
      parsedAudit = {
        summary: generated.fullText,
        riskyClauses: [],
        missingPoints: [],
      };
    }

    const validTags = new Set(sources.map((s) => s.sourceTag));
    const { citedTags } = validateCitationIntegrity(generated.fullText, validTags);

    // 4. Comptabilisation quota/coût SANS stocker le contenu du document utilisateur (F16)
    if (!user) {
      await recordVisitorUsage(request, "doc_check");
    } else {
      try {
        const adminDb = getSupabaseAdminClient();
        await adminDb.from("usage_logs").insert({
          user_id: user.id,
          action_type: "doc_check",
          model_used: generated.usage.model,
          prompt_tokens: generated.usage.promptTokens,
          output_tokens: generated.usage.outputTokens,
          estimated_cost_fcfa: generated.usage.estimatedCostFcfa,
          latency_ms: Date.now() - startedAt,
          grounded: citedTags.length > 0,
        });
      } catch {
        // Ignore si service_role absent en local
      }
    }

    return NextResponse.json({
      documentType: docType,
      fileName,
      retained: false,
      grounded: citedTags.length > 0,
      summary: parsedAudit.summary ?? "Vérification terminée.",
      riskyClauses: (parsedAudit.riskyClauses ?? []).map((item) => ({
        severity:
          item.severity === "high" || item.severity === "low"
            ? item.severity
            : "medium",
        clauseExcerpt: item.clauseExcerpt ?? "",
        issue: item.issue ?? "",
        legalBasis: item.legalBasis ?? "",
        sourceTag: validTags.has(String(item.sourceTag)) ? item.sourceTag : "",
      })),
      missingPoints: (parsedAudit.missingPoints ?? []).map((item) => ({
        item: item.item ?? "",
        explanation: item.explanation ?? "",
        legalBasis: item.legalBasis ?? "",
        sourceTag: validTags.has(String(item.sourceTag)) ? item.sourceTag : "",
      })),
      sources,
      citedSourceTags: citedTags,
      disclaimer:
        "Traitement strictement éphémère : votre document n'a pas été enregistré et ne sert jamais à entraîner un modèle IA. Cette analyse est une aide à la recherche et ne remplace pas un avocat.",
      meta: {
        latencyMs: Date.now() - startedAt,
        estimatedCostFcfa: generated.usage.estimatedCostFcfa,
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Erreur interne lors de la vérification du document.",
      },
      { status: 500 }
    );
  }
}
