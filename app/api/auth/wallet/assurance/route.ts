import { NextResponse, type NextRequest } from "next/server";
import { getAddress, isAddress } from "viem";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  dojangAssuranceDisplay,
  readDojangVerification,
} from "@/packages/blockchain/dojang";
import { resolveUpIdForAddress } from "@/packages/blockchain/up-id";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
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

  const value = request.nextUrl.searchParams.get("address");
  if (!value || !isAddress(value)) {
    return NextResponse.json(
      { error: "올바른 EVM 지갑 주소가 필요합니다." },
      { status: 400 },
    );
  }

  const address = getAddress(value);
  const normalizedAddress = address.toLowerCase();
  const admin = createSupabaseAdminClient();
  const { data: wallet } = await admin
    .from("wallets")
    .select("id, address, is_primary")
    .eq("user_id", user.id)
    .eq("address", normalizedAddress)
    .maybeSingle();

  if (!wallet) {
    return NextResponse.json(
      { error: "먼저 SIWE 서명으로 이 지갑을 연결해 주세요." },
      { status: 403 },
    );
  }

  let verification;
  try {
    verification = await readDojangVerification(address);
  } catch {
    return NextResponse.json(
      { error: "GIWA Dojang 상태를 조회하지 못했습니다." },
      { status: 503 },
    );
  }

  const { error: snapshotError } = await admin
    .from("wallet_verification_snapshots")
    .insert({
      wallet_id: wallet.id,
      chain_id: verification.chainId,
      verifier_address:
        verification.verifierAddress.toLowerCase(),
      attester_id: verification.attesterId.toLowerCase(),
      assurance_label: verification.assurance,
      is_verified: verification.isVerified,
      observed_block_number:
        verification.observedBlockNumber.toString(),
      observed_block_hash:
        verification.observedBlockHash?.toLowerCase() ?? null,
      checked_at: verification.checkedAt,
    });

  if (snapshotError) {
    return NextResponse.json(
      { error: "Dojang 검증 결과를 기록하지 못했습니다." },
      { status: 503 },
    );
  }

  await admin
    .from("wallets")
    .update({
      last_verified_block:
        verification.observedBlockNumber.toString(),
    })
    .eq("id", wallet.id)
    .eq("user_id", user.id);

  let upId = null;
  if (process.env.UP_ID_ETHEREUM_RPC_URL?.trim()) {
    try {
      upId = await resolveUpIdForAddress(address);
      if (upId) {
        await admin.from("wallet_names").upsert(
          {
            wallet_id: wallet.id,
            namespace: "up.id",
            name: upId.name,
            resolved_address: upId.address.toLowerCase(),
            resolved_at: upId.resolvedAt,
          },
          {
            onConflict: "wallet_id,namespace",
          },
        );
      }
    } catch {
      // up.id is optional display metadata and never blocks Dojang status.
    }
  }

  return NextResponse.json(
    {
      walletId: wallet.id,
      address,
      primary: wallet.is_primary,
      dojang: {
        isVerified: verification.isVerified,
        assurance: verification.assurance,
        label: dojangAssuranceDisplay(
          verification.assurance,
          verification.isVerified,
        ),
        verifierAddress: verification.verifierAddress,
        attesterId: verification.attesterId,
        observedBlockNumber:
          verification.observedBlockNumber.toString(),
        observedBlockHash: verification.observedBlockHash,
        checkedAt: verification.checkedAt,
      },
      upId,
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
