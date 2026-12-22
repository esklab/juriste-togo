import { NextResponse } from "next/server";
import { z } from "zod";
import { getOptionalAuthUser } from "@/lib/auth-user";
import { getSupabaseAdminClient } from "@/lib/supabase";

export const runtime = "nodejs";

const feedbackSchema = z.object({
  messageId: z.string().uuid().optional().nullable(),
  question: z.string().trim().min(1).max(3000),
  answer: z.string().trim().min(1).max(12000),
  rating: z.enum(["useful", "incorrect"]),
  comment: z.string().trim().max(1500).optional().nullable(),
  sources: z
    .array(
      z.object({
        sourceTag: z.string(),
        chunkId: z.string(),
        citation: z.string(),
        jurisdiction: z.string(),
      })
    )
    .max(15)
    .optional(),
});

/**
 * POST /api/feedback (F7)
 * Enregistre un retour qualité (Utile / Incorrect + commentaire) avec la requête
 * et les sources associées pour la file de relecture du conseil scientifique.
 */
export async function POST(request: Request) {
  try {
    const rawBody: unknown = await request.json();
    const parsed = feedbackSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Retour qualité invalide.",
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const user = await getOptionalAuthUser(request);
    const adminDb = getSupabaseAdminClient();

    const { data, error } = await adminDb
      .from("feedback")
      .insert({
        message_id: parsed.data.messageId ?? null,
        user_id: user?.id ?? null,
        question_text: parsed.data.question,
        answer_text: parsed.data.answer,
        sources_snapshot: parsed.data.sources ?? [],
        rating: parsed.data.rating,
        comment: parsed.data.comment || null,
      })
      .select("id, rating, created_at")
      .single();

    if (error) {
      return NextResponse.json(
        { error: `Impossible d'enregistrer le retour : ${error.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({ feedback: data }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Erreur interne lors de l'enregistrement du retour.",
      },
      { status: 500 }
    );
  }
}
