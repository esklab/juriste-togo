import { NextResponse } from "next/server";
import { getOptionalAuthUser } from "@/lib/auth-user";
import { checkUserQuota } from "@/lib/quotas";

export const runtime = "nodejs";

/**
 * GET /api/quota (F8)
 * Retourne le plan actif, le quota quotidien consommé et les droits d'export PDF.
 */
export async function GET(request: Request) {
  const user = await getOptionalAuthUser(request);
  const quota = await checkUserQuota(request, user, "chat");
  return NextResponse.json({
    authenticated: Boolean(user),
    email: user?.email ?? null,
    role: user?.role ?? "visitor",
    quota,
  });
}
