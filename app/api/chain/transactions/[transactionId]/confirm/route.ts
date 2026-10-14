import { NextResponse, type NextRequest } from "next/server";
import {
  getAddress,
  isAddressEqual,
  isHash,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createGiwaPublicClient,
  getGiwaRuntimeConfig,
  giwaExplorerTransactionUrl,
} from "@/packages/blockchain/config";
import {
  assertEscrowReceipt,
  decodeEscrowReceipt,
  GIDAN_ESCROW_EVENT_NAMES,
  type GidanEscrowEventName,
} from "@/packages/blockchain/escrow";
import { canReportIntentTransaction } from "@/packages/auth/chain-intent-access";
import { updateSourceRecordIntent } from "@/packages/blockchain/source-record-intent";
import { applyEventProjection } from "@/packages/blockchain/indexer-service";
import {
  assertSafeExecutionReceipt,
  assertSafeExecutionTransaction,
  getGidanSafeAddress,
} from "@/packages/blockchain/safe-execution";
import {
  toJsonValue,
  type IndexedEscrowEvent,
} from "@/packages/blockchain/indexer";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ transactionId: string }>;
};

type IntentRow = {
  id: string;
  contract_id: string;
  status: string;
  transaction_hash: string | null;
  execution_mode: "eoa" | "safe";
  submitted_by_user_id: string | null;
  source_record_type: string | null;
  source_record_id: string | null;
  from_address: string;
  to_address: string;
  calldata: string;
  expected_event_name: string;
  expected_event_args: Record<string, unknown>;
  write_intent: { value?: string | null } | null;
};

export async function POST(
  _request: NextRequest,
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

  const { transactionId } = await context.params;
  const admin = createSupabaseAdminClient();
  const { data: intentData } = await admin
    .from("chain_transactions")
    .select(
      "id, contract_id, status, transaction_hash, execution_mode, submitted_by_user_id, source_record_type, source_record_id, from_address, to_address, calldata, expected_event_name, expected_event_args, write_intent",
    )
    .eq("id", transactionId)
    .maybeSingle();
  if (!intentData) {
    return NextResponse.json(
      { error: "트랜잭션 요청을 찾지 못했습니다." },
      { status: 404 },
    );
  }

  const intent = intentData as IntentRow;
  if (
    !(await canReportIntentTransaction({ admin, userId: user.id, intent }))
  ) {
    return NextResponse.json(
      { error: "트랜잭션 요청을 찾지 못했습니다." },
      { status: 404 },
    );
  }
  if (
    intent.status === "confirmed" ||
    intent.status === "safe" ||
    intent.status === "finalized"
  ) {
    const config = getGiwaRuntimeConfig();
    return NextResponse.json({
      transactionId: intent.id,
      transactionHash: intent.transaction_hash,
      status: intent.status,
      explorerUrl: intent.transaction_hash
        ? giwaExplorerTransactionUrl(
            intent.transaction_hash as Hash,
            config,
          )
        : null,
    });
  }
  if (
    !["submitted", "preconfirmed"].includes(intent.status) ||
    !intent.transaction_hash ||
    !isHash(intent.transaction_hash)
  ) {
    return NextResponse.json(
      { error: "아직 제출되지 않았거나 확정할 수 없는 요청입니다." },
      { status: 409 },
    );
  }
  if (
    !isGidanEscrowEventName(intent.expected_event_name) ||
    !intent.calldata
  ) {
    return NextResponse.json(
      { error: "저장된 트랜잭션 검증 정보가 올바르지 않습니다." },
      { status: 409 },
    );
  }

  try {
    const config = getGiwaRuntimeConfig();
    const expectedToAddress = getAddress(intent.to_address);
    const expectedFromAddress = getAddress(intent.from_address);
    if (
      !config.escrowAddress ||
      !isAddressEqual(config.escrowAddress, expectedToAddress)
    ) {
      throw new Error("승인된 에스크로 배포 주소와 요청이 다릅니다.");
    }

    const { data: approvedContract } = await admin
      .from("blockchain_contracts")
      .select("id")
      .eq("id", intent.contract_id)
      .eq("chain_id", config.chainId)
      .eq("address", config.escrowAddress.toLowerCase())
      .eq("name", "GidanMilestoneEscrowV1")
      .eq("is_active", true)
      .maybeSingle();
    if (!approvedContract) {
      throw new Error("승인된 활성 에스크로 배포를 찾지 못했습니다.");
    }

    const hash = intent.transaction_hash as Hash;
    const client = createGiwaPublicClient(config);
    const transaction = await client.getTransaction({ hash });
    const expectedValue = BigInt(intent.write_intent?.value ?? "0");
    const isSafeExecution = intent.execution_mode === "safe";
    const safeAddress = isSafeExecution ? getGidanSafeAddress() : null;
    if (isSafeExecution && safeAddress) {
      // from/to/input equality cannot hold for a Safe execution. The equivalent
      // guarantee is that the Safe CALLed the approved escrow with exactly our
      // calldata -- see packages/blockchain/safe-execution.ts.
      try {
        assertSafeExecutionTransaction({
          transaction,
          safeAddress,
          escrowAddress: expectedToAddress,
          expectedCalldata: intent.calldata as Hex,
        });
      } catch (error) {
        throw new TerminalConfirmationError(
          error instanceof Error
            ? error.message
            : "Safe 실행 트랜잭션이 서버가 준비한 요청과 다릅니다.",
        );
      }
    } else if (
      !isAddressEqual(transaction.from, expectedFromAddress) ||
      !transaction.to ||
      !isAddressEqual(transaction.to, expectedToAddress) ||
      transaction.input.toLowerCase() !== intent.calldata ||
      transaction.value !== expectedValue
    ) {
      throw new TerminalConfirmationError(
        "체인에 제출된 트랜잭션이 서버가 준비한 요청과 다릅니다.",
      );
    }

    const receipt = await client.waitForTransactionReceipt({
      hash,
      confirmations: 1,
      timeout: 60_000,
    });
    if (isSafeExecution && safeAddress) {
      try {
        assertSafeExecutionReceipt({ receipt, safeAddress });
      } catch (error) {
        throw new TerminalConfirmationError(
          error instanceof Error
            ? error.message
            : "Safe 실행 영수증 검증에 실패했습니다.",
        );
      }
    }
    try {
      assertEscrowReceipt({
        receipt,
        contractAddress: config.escrowAddress,
        expectedEvent: intent.expected_event_name,
        expectedArgs: intent.expected_event_args,
      });
    } catch (error) {
      throw new TerminalConfirmationError(
        error instanceof Error
          ? error.message
          : "에스크로 영수증 검증에 실패했습니다.",
      );
    }

    const decodedEvents = decodeEscrowReceipt(
      receipt,
      config.escrowAddress,
    );
    const indexedEvents = decodedEvents.map(
      (event): IndexedEscrowEvent => ({
        eventName: event.eventName,
        args: toJsonValue(event.args) as Record<
          string,
          ReturnType<typeof toJsonValue>
        >,
        contractAddress: getAddress(
          config.escrowAddress as Address,
        ),
        transactionHash: event.transactionHash,
        blockNumber: event.blockNumber,
        blockHash: event.blockHash,
        logIndex: event.logIndex,
      }),
    );

    // The event row must land before the projection: the state authority
    // trigger installed by 20260730090000 refuses any agreement or milestone
    // state change that no confirmed chain_events row justifies, and this is the
    // row that justifies it. runGiwaIndexer uses the same order.
    //
    // Projection is idempotent, so an interruption between the two leaves a
    // stored event that has not been projected yet -- which is exactly the case
    // runGiwaIndexer repairs by re-applying the projection for events it finds
    // already stored.
    for (const event of indexedEvents) {
      const { error: eventError } = await admin
        .from("chain_events")
        .upsert(
          {
            chain_transaction_id: intent.id,
            chain_id: config.chainId,
            transaction_hash: hash.toLowerCase(),
            contract_address: config.escrowAddress.toLowerCase(),
            event_name: event.eventName,
            log_index: event.logIndex,
            block_number: event.blockNumber.toString(),
            block_hash: event.blockHash.toLowerCase(),
            decoded_payload: event.args,
            finality_status: "confirmed",
            removed_at: null,
            observed_at: new Date().toISOString(),
          },
          {
            onConflict:
              "chain_id,contract_address,transaction_hash,log_index",
          },
        );
      if (eventError) {
        throw new Error(
          `확정 이벤트를 저장하지 못했습니다: ${eventError.message}`,
        );
      }
      await applyEventProjection(admin, event, config.chainId);
    }

    const { error: transactionError } = await admin
      .from("chain_transactions")
      .update({
        status: "confirmed",
        block_number: receipt.blockNumber.toString(),
        block_hash: receipt.blockHash.toLowerCase(),
        confirmed_at: new Date().toISOString(),
        failure_reason: null,
      })
      .eq("id", intent.id)
      .in("status", ["submitted", "preconfirmed"])
      .eq("transaction_hash", hash.toLowerCase());
    if (transactionError) {
      throw new Error(
        `확정 상태를 저장하지 못했습니다: ${transactionError.message}`,
      );
    }

    return NextResponse.json(
      {
        transactionId: intent.id,
        transactionHash: hash,
        status: "confirmed",
        blockNumber: receipt.blockNumber.toString(),
        expectedEvent: intent.expected_event_name,
        explorerUrl: giwaExplorerTransactionUrl(hash, config),
      },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "트랜잭션을 확정하지 못했습니다.";
    const isPending =
      /not found|could not be found|timeout|timed out|pending/iu.test(
        message,
      );
    if (error instanceof TerminalConfirmationError) {
      await admin
        .from("chain_transactions")
        .update({
          status: "failed",
          failure_reason: message.slice(0, 1000),
          failed_at: new Date().toISOString(),
        })
        .eq("id", intent.id)
        .in("status", ["submitted", "preconfirmed"]);
      // The evidence row has to be released with it. A dispute left non-cancelled
      // keeps occupying its milestone's only live slot under
      // disputes_one_live_per_milestone_idx, which would block every future
      // dispute on that milestone -- the deadlock 20260730080000 removed.
      await updateSourceRecordIntent(
        admin,
        intent.source_record_type,
        intent.source_record_id,
        "cancelled",
      );
    }
    return NextResponse.json(
      {
        error: isPending
          ? "일반 GIWA RPC의 블록 확정을 기다리고 있습니다."
          : message,
      },
      { status: isPending ? 425 : 409 },
    );
  }
}

class TerminalConfirmationError extends Error {}

function isGidanEscrowEventName(
  value: string,
): value is GidanEscrowEventName {
  return (GIDAN_ESCROW_EVENT_NAMES as readonly string[]).includes(
    value,
  );
}
