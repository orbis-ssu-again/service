import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ applicationId: string }>;
};

export async function PATCH(
  _request: Request,
  context: RouteContext,
) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { error: "로그인이 필요합니다." },
      { status: 401 },
    );
  }
  const { applicationId } = await context.params;
  const admin = createSupabaseAdminClient();
  const { data: developer } = await admin
    .from("developers")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!developer) {
    return NextResponse.json(
      { error: "개발자 프로필이 필요합니다." },
      { status: 403 },
    );
  }
  const { data, error } = await admin
    .from("quest_applications")
    .update({ status: "withdrawn" })
    .eq("id", applicationId)
    .eq("developer_id", developer.id)
    .eq("status", "submitted")
    .select("id")
    .maybeSingle();
  if (error || !data) {
    return NextResponse.json(
      { error: "현재 철회할 수 있는 지원서가 아닙니다." },
      { status: 409 },
    );
  }
  return NextResponse.json({ withdrawn: true });
}
