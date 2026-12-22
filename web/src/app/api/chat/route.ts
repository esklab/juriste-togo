import { NextResponse } from "next/server";
import { z } from "zod";
import { getOptionalAuthUser } from "@/lib/auth-user";
import { checkUserQuota, recordVisitorUsage } from "@/lib/quotas";
import { createLegalRagStream, runLegalRagPipeline } from "@/lib/rag";

export const runtime = "nodejs";
export const maxDuration = 60;

const jurisdictionEnum = z.enum(["TOGO", "OHADA", "UEMOA", "CEDEAO"]);
const domainEnum = z.enum(["affaires", "travail", "autre"]);
const moduleEnum = z.enum(["legislation", "jurisprudence"]);

const chatRequestSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, "Veuillez poser une question juridique d'au moins 3 caractères.")
    .max(2000, "La question ne doit pas dépasser 2 000 caractères."),
  conversationId: z.string().uuid().optional(),
  jurisdictions: z.array(jurisdictionEnum).optional(),
  domains: z.array(domainEnum).optional(),
  modules: z.array(moduleEnum).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(4000),
      })
    )
    .max(12)
    .optional(),
  matchCount: z.number().int().min(1).max(12).optional(),
  includeTestFixtures: z.boolean().optional(),
  stream: z.boolean().optional(),
});

export async function POST(request: Request) {
  try {
    const rawBody: unknown = await request.json();
    const parsed = chatRequestSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Requête invalide.",
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const user = await getOptionalAuthUser(request);

    // F8 : vérification du quota quotidien en base (visiteur ou plan actif)
    const quota = await checkUserQuota(request, user, "chat");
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

    if (!user) {
      void recordVisitorUsage(request, "chat");
    }

    // Mode streaming temps réel (F2) par défaut si stream === true
    if (parsed.data.stream) {
      const stream = createLegalRagStream(parsed.data, user);
      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
    }

    // Mode JSON synchrone (pour intégrations et harnais d'évaluation Section 16)
    const result = await runLegalRagPipeline(parsed.data, user);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Une erreur interne est survenue lors du traitement de la question.";

    const isConfigError =
      message.includes("GEMINI_API_KEY") || message.includes("Configuration Supabase");

    return NextResponse.json(
      { error: message },
      { status: isConfigError ? 503 : 500 }
    );
  }
}
