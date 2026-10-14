import type { NextRequest } from "next/server";
import { updateSupabaseSession } from "@/lib/supabase/proxy";

export async function proxy(request: NextRequest) {
  return updateSupabaseSession(request);
}

export const config = {
  matcher: [
    "/developer/:path*",
    "/sponsors/:path*",
    "/agreements/:path*",
    "/admin/:path*",
    "/api/auth/:path*",
    "/api/agreements/:path*",
    "/api/applications/:path*",
    "/api/chain/:path*",
    "/api/admin/:path*",
  ],
};
