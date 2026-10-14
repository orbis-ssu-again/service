import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase
      .from("public_challenge_summaries")
      .select("id")
      .limit(1);

    if (error) {
      return Response.json(
        {
          service: "supabase",
          status: "unavailable",
          code: error.code,
        },
        { status: 503 },
      );
    }

    return Response.json({
      service: "supabase",
      status: "ok",
    });
  } catch {
    return Response.json(
      {
        service: "supabase",
        status: "not_configured",
      },
      { status: 503 },
    );
  }
}
