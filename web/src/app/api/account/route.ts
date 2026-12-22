import { NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseUserClient, requireAuthUser } from "@/lib/auth-user";
import { checkUserQuota } from "@/lib/quotas";
import { getSupabaseAdminClient } from "@/lib/supabase";

export const runtime = "nodejs";

const updateProfileSchema = z.object({
  fullName: z.string().trim().max(120).optional(),
  country: z.string().trim().min(2).max(80).optional(),
  profession: z.string().trim().max(120).optional(),
});

/**
 * GET /api/account — Profil, rôle, plan actif et quota du jour.
 */
export async function GET(request: Request) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const db = getSupabaseUserClient(auth.user.accessToken);
  const [{ data: profile }, quota] = await Promise.all([
    db
      .from("profiles")
      .select("id, email, full_name, country, profession, created_at")
      .eq("id", auth.user.id)
      .maybeSingle(),
    checkUserQuota(request, auth.user, "chat"),
  ]);

  return NextResponse.json({
    user: {
      id: auth.user.id,
      email: auth.user.email,
      role: auth.user.role,
    },
    profile: profile ?? {
      id: auth.user.id,
      email: auth.user.email,
      full_name: "",
      country: "Togo",
      profession: "",
    },
    quota,
  });
}

/**
 * PATCH /api/account — Met à jour les informations de profil.
 */
export async function PATCH(request: Request) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  const rawBody: unknown = await request.json();
  const parsed = updateProfileSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Informations de profil invalides." },
      { status: 400 }
    );
  }

  const db = getSupabaseUserClient(auth.user.accessToken);
  const { data, error } = await db
    .from("profiles")
    .upsert(
      {
        id: auth.user.id,
        email: auth.user.email,
        full_name: parsed.data.fullName ?? "",
        country: parsed.data.country ?? "Togo",
        profession: parsed.data.profession ?? "",
      },
      { onConflict: "id" }
    )
    .select("id, email, full_name, country, profession")
    .single();

  if (error) {
    return NextResponse.json(
      { error: `Impossible de mettre à jour le profil : ${error.message}` },
      { status: 500 }
    );
  }

  return NextResponse.json({ profile: data });
}

/**
 * DELETE /api/account (Section 13 & 14)
 * Suppression définitive du compte et de toutes les données personnelles (cascade DB).
 */
export async function DELETE(request: Request) {
  const auth = await requireAuthUser(request);
  if (!auth.ok) return auth.response;

  try {
    const adminDb = getSupabaseAdminClient();
    const { error } = await adminDb.auth.admin.deleteUser(auth.user.id);
    if (error) {
      return NextResponse.json(
        { error: `Impossible de supprimer le compte : ${error.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({ deleted: true });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Erreur serveur lors de la suppression du compte.",
      },
      { status: 503 }
    );
  }
}
