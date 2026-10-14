import { NextResponse, type NextRequest } from "next/server";
import { getAddress, isAddress } from "viem";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { readDojangVerification } from "@/packages/blockchain/dojang";
import { resolveUpIdForAddress } from "@/packages/blockchain/up-id";

export const runtime = "nodejs";

const ALLOWED_PUBLISHED_FIELDS = new Set([
  "display_name",
  "github_username",
  "github_avatar_url",
  "repository",
  "commit_sha",
  "skills",
  "evaluation",
  "wallet_address",
  "wallet_name",
  "dojang_assurance",
]);

type PublishBody = {
  submissionId?: unknown;
  headline?: unknown;
  skills?: unknown;
  publishedFields?: unknown;
  walletAddress?: unknown;
  consent?: unknown;
};

export async function POST(request: NextRequest) {
  if (Number(request.headers.get("content-length") ?? 0) > 16_384) {
    return NextResponse.json(
      { error: "요청 본문이 너무 큽니다." },
      { status: 413 },
    );
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { error: "GitHub 로그인이 필요합니다." },
      { status: 401 },
    );
  }

  let body: PublishBody;
  try {
    body = (await request.json()) as PublishBody;
  } catch {
    return NextResponse.json(
      { error: "올바른 JSON 요청이 아닙니다." },
      { status: 400 },
    );
  }

  const headline =
    typeof body.headline === "string" ? body.headline.trim() : "";
  const skills = Array.isArray(body.skills)
    ? [
        ...new Set(
          body.skills
            .filter(
              (skill): skill is string =>
                typeof skill === "string",
            )
            .map((skill) => skill.trim())
            .filter(Boolean),
        ),
      ].slice(0, 20)
    : [];
  const publishedFields = Array.isArray(body.publishedFields)
    ? [
        ...new Set(
          body.publishedFields.filter(
            (field): field is string =>
              typeof field === "string" &&
              ALLOWED_PUBLISHED_FIELDS.has(field),
          ),
        ),
      ]
    : [];

  if (
    body.consent !== true ||
    typeof body.submissionId !== "string" ||
    headline.length < 1 ||
    headline.length > 160 ||
    skills.some((skill) => skill.length > 80) ||
    publishedFields.length === 0 ||
    typeof body.walletAddress !== "string" ||
    !isAddress(body.walletAddress)
  ) {
    return NextResponse.json(
      { error: "공개 동의와 프로필 입력값을 확인해 주세요." },
      { status: 400 },
    );
  }

  const walletAddress = getAddress(body.walletAddress);
  const admin = createSupabaseAdminClient();
  const { data: wallet } = await admin
    .from("wallets")
    .select("id, address")
    .eq("user_id", user.id)
    .eq("address", walletAddress.toLowerCase())
    .eq("is_primary", true)
    .maybeSingle();

  if (!wallet) {
    return NextResponse.json(
      { error: "연결된 primary wallet이 아닙니다." },
      { status: 403 },
    );
  }

  let verification;
  try {
    verification = await readDojangVerification(walletAddress);
  } catch {
    return NextResponse.json(
      { error: "현재 Dojang 상태를 확인하지 못했습니다." },
      { status: 503 },
    );
  }

  if (!verification.isVerified) {
    return NextResponse.json(
      {
        error:
          "현재 Dojang 검증이 유효하지 않아 프로필을 공개할 수 없습니다.",
      },
      { status: 403 },
    );
  }

  const { data: snapshot, error: snapshotError } = await admin
    .from("wallet_verification_snapshots")
    .insert({
      wallet_id: wallet.id,
      chain_id: verification.chainId,
      verifier_address:
        verification.verifierAddress.toLowerCase(),
      attester_id: verification.attesterId.toLowerCase(),
      assurance_label: verification.assurance,
      is_verified: true,
      observed_block_number:
        verification.observedBlockNumber.toString(),
      observed_block_hash:
        verification.observedBlockHash?.toLowerCase() ?? null,
      checked_at: verification.checkedAt,
    })
    .select("id")
    .single();

  if (snapshotError || !snapshot) {
    return NextResponse.json(
      { error: "Dojang 검증 근거를 기록하지 못했습니다." },
      { status: 503 },
    );
  }

  if (process.env.UP_ID_ETHEREUM_RPC_URL?.trim()) {
    try {
      const upId = await resolveUpIdForAddress(walletAddress);
      if (upId) {
        await admin.from("wallet_names").upsert(
          {
            wallet_id: wallet.id,
            namespace: "up.id",
            name: upId.name,
            resolved_address: upId.address.toLowerCase(),
            resolved_at: upId.resolvedAt,
          },
          { onConflict: "wallet_id,namespace" },
        );
      }
    } catch {
      // Optional display metadata never overrides the signed wallet address.
    }
  }

  const { data: listingId, error } = await admin.rpc(
    "publish_developer_listing",
    {
      requested_user_id: user.id,
      requested_submission_id: body.submissionId,
      requested_headline: headline,
      requested_skills: skills,
      requested_published_fields: publishedFields,
    },
  );

  if (error || !listingId) {
    return NextResponse.json(
      {
        error:
          "대학생 자격, 평가 완료 상태와 공개 동의 조건을 모두 충족해야 합니다.",
      },
      { status: 409 },
    );
  }

  return NextResponse.json(
    {
      listingId,
      published: true,
      dojangAssurance: verification.assurance,
      walletAddress,
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
