import { NextResponse, type NextRequest } from "next/server";
import { getAddress, isAddress } from "viem";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { GIWA_SEPOLIA_CHAIN_ID } from "@/packages/blockchain/config";
import {
  buildSiweMessage,
  createSiweNonce,
  hashSiweNonce,
  SIWE_NONCE_TTL_MS,
  SIWE_STATEMENT,
} from "@/packages/blockchain/siwe";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (Number(request.headers.get("content-length") ?? 0) > 4096) {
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

  let body: { address?: unknown };
  try {
    body = (await request.json()) as { address?: unknown };
  } catch {
    return NextResponse.json(
      { error: "올바른 JSON 요청이 아닙니다." },
      { status: 400 },
    );
  }

  if (typeof body.address !== "string" || !isAddress(body.address)) {
    return NextResponse.json(
      { error: "올바른 EVM 지갑 주소가 필요합니다." },
      { status: 400 },
    );
  }

  const address = getAddress(body.address);
  const normalizedAddress = address.toLowerCase();
  const requestUrl = new URL(request.url);
  const domain = requestUrl.host;
  const uri = `${requestUrl.origin}/developer/wallet`;
  const issuedAt = new Date();
  const expirationTime = new Date(
    issuedAt.getTime() + SIWE_NONCE_TTL_MS,
  );
  const nonce = createSiweNonce();
  const message = buildSiweMessage({
    domain,
    address,
    statement: SIWE_STATEMENT,
    uri,
    chainId: GIWA_SEPOLIA_CHAIN_ID,
    nonce,
    issuedAt: issuedAt.toISOString(),
    expirationTime: expirationTime.toISOString(),
  });

  const admin = createSupabaseAdminClient();
  const { error: retireError } = await admin
    .from("wallet_link_nonces")
    .update({ consumed_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("address", normalizedAddress)
    .is("consumed_at", null);

  if (retireError) {
    return NextResponse.json(
      { error: "기존 지갑 연결 요청을 정리하지 못했습니다." },
      { status: 503 },
    );
  }

  const { data: record, error } = await admin
    .from("wallet_link_nonces")
    .insert({
      user_id: user.id,
      address: normalizedAddress,
      chain_id: GIWA_SEPOLIA_CHAIN_ID,
      nonce_hash: hashSiweNonce(nonce),
      message,
      domain,
      uri,
      issued_at: issuedAt.toISOString(),
      expires_at: expirationTime.toISOString(),
    })
    .select("id")
    .single();

  if (error || !record) {
    return NextResponse.json(
      { error: "지갑 서명 요청을 만들지 못했습니다." },
      { status: 503 },
    );
  }

  return NextResponse.json(
    {
      nonceId: record.id,
      message,
      address,
      chainId: GIWA_SEPOLIA_CHAIN_ID,
      expiresAt: expirationTime.toISOString(),
    },
    {
      status: 201,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
