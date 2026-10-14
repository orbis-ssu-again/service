import { NextResponse, type NextRequest } from "next/server";
import { getAddress, isHex, type Hex } from "viem";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createGiwaPublicClient,
  GIWA_SEPOLIA_CHAIN_ID,
} from "@/packages/blockchain/config";
import {
  hashSiweNonce,
  parseSiweMessage,
  SiweValidationError,
  verifySiweMessage,
} from "@/packages/blockchain/siwe";

export const runtime = "nodejs";

type VerifyBody = {
  nonceId?: unknown;
  message?: unknown;
  signature?: unknown;
};

export async function POST(request: NextRequest) {
  if (Number(request.headers.get("content-length") ?? 0) > 24_000) {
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

  let body: VerifyBody;
  try {
    body = (await request.json()) as VerifyBody;
  } catch {
    return NextResponse.json(
      { error: "올바른 JSON 요청이 아닙니다." },
      { status: 400 },
    );
  }

  if (
    typeof body.nonceId !== "string" ||
    typeof body.message !== "string" ||
    typeof body.signature !== "string" ||
    body.message.length > 4096 ||
    body.signature.length > 16_384 ||
    !isHex(body.signature)
  ) {
    return NextResponse.json(
      { error: "서명 검증 요청 형식이 올바르지 않습니다." },
      { status: 400 },
    );
  }

  let parsedAddress: string;
  let parsedNonce: string;
  try {
    const parsed = parseSiweMessage(body.message);
    parsedAddress = getAddress(parsed.address).toLowerCase();
    parsedNonce = parsed.nonce;
  } catch {
    return NextResponse.json(
      { error: "SIWE 메시지 형식이 올바르지 않습니다." },
      { status: 400 },
    );
  }

  const admin = createSupabaseAdminClient();
  const { data: nonceRecord } = await admin
    .from("wallet_link_nonces")
    .select(
      "id, address, chain_id, nonce_hash, message, domain, uri, expires_at, failed_attempts",
    )
    .eq("id", body.nonceId)
    .eq("user_id", user.id)
    .eq("address", parsedAddress)
    .is("consumed_at", null)
    .maybeSingle();

  if (!nonceRecord || nonceRecord.message !== body.message) {
    return NextResponse.json(
      { error: "서명 요청이 만료되었거나 이미 사용되었습니다." },
      { status: 409 },
    );
  }

  const currentUrl = new URL(request.url);
  const expectedUri = `${currentUrl.origin}/developer/wallet`;
  if (
    nonceRecord.domain !== currentUrl.host ||
    nonceRecord.uri !== expectedUri
  ) {
    await registerFailure(admin, body.nonceId, user.id);
    return NextResponse.json(
      { error: "서명 요청의 출처가 현재 앱과 일치하지 않습니다." },
      { status: 400 },
    );
  }

  try {
    const client = createGiwaPublicClient();
    await verifySiweMessage(
      body.message,
      body.signature as Hex,
      {
        domain: nonceRecord.domain,
        uri: nonceRecord.uri,
        chainId: GIWA_SEPOLIA_CHAIN_ID,
        nonceHash: nonceRecord.nonce_hash,
      },
      ({ address, message, signature }) =>
        client.verifyMessage({
          address,
          message,
          signature,
        }),
    );
  } catch (error) {
    await registerFailure(admin, body.nonceId, user.id);
    const message =
      error instanceof SiweValidationError
        ? error.message
        : "지갑 서명을 검증하지 못했습니다.";

    return NextResponse.json({ error: message }, { status: 400 });
  }

  const nonceHash = hashSiweNonce(parsedNonce);
  const { data: walletId, error: consumeError } = await admin.rpc(
    "consume_wallet_link_nonce",
    {
      requested_nonce_id: body.nonceId,
      requested_user_id: user.id,
      requested_address: parsedAddress,
      requested_nonce_hash: nonceHash,
      requested_chain_id: GIWA_SEPOLIA_CHAIN_ID,
    },
  );

  if (consumeError) {
    const isConflict = consumeError.code === "23505";
    return NextResponse.json(
      {
        error: isConflict
          ? "이 지갑은 이미 다른 GIDAN 계정에 연결되어 있습니다."
          : "지갑 연결을 저장하지 못했습니다.",
      },
      { status: isConflict ? 409 : 503 },
    );
  }

  if (!walletId) {
    return NextResponse.json(
      { error: "서명 요청이 만료되었거나 이미 사용되었습니다." },
      { status: 409 },
    );
  }

  return NextResponse.json(
    {
      walletId,
      address: getAddress(parsedAddress),
      chainId: GIWA_SEPOLIA_CHAIN_ID,
      linked: true,
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}

async function registerFailure(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  nonceId: string,
  userId: string,
) {
  await admin.rpc("register_wallet_link_failure", {
    requested_nonce_id: nonceId,
    requested_user_id: userId,
  });
}
