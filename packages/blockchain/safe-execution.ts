import {
  decodeEventLog,
  decodeFunctionData,
  getAddress,
  isAddressEqual,
  parseAbi,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";

/**
 * Verification for escrow calls that a Gnosis Safe executes on our behalf.
 *
 * The escrow's resolveDispute is onlyRole(ARBITER_ROLE) and that role is held by
 * the GIDAN Safe, so the only transaction that can ever emit DisputeResolved is
 * a Safe execution. Such a transaction has from = the executing owner,
 * to = the Safe, and input = execTransaction(...) wrapping our calldata, so the
 * from/to/input equality used for direct EOA calls cannot hold.
 *
 * What actually has to be true is unchanged, and is checked here instead:
 * the Safe called the approved escrow with exactly the calldata we prepared,
 * as a CALL, with no value, and the execution succeeded.
 *
 * Who executed it is deliberately not constrained. The Safe only executes with
 * threshold signatures, so the authority is the Safe's own approval, not the
 * address that paid for gas.
 */

export const SAFE_EXECUTION_ABI = parseAbi([
  "function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) returns (bool success)",
  "event ExecutionSuccess(bytes32 txHash, uint256 payment)",
  "event ExecutionFailure(bytes32 txHash, uint256 payment)",
]);

/** Safe Enum.Operation. DELEGATECALL would run other code in the Safe's own storage. */
const OPERATION_CALL = 0;

export function getGidanSafeAddress(
  environment: Record<string, string | undefined> = process.env,
): Address {
  const value = environment.GIDAN_SAFE_ADDRESS?.trim();
  if (!value) {
    throw new Error("GIDAN_SAFE_ADDRESS is not configured.");
  }

  return getAddress(value);
}

/**
 * Checks the transaction itself. Usable before a receipt exists, which is what
 * /submitted needs.
 */
export function assertSafeExecutionTransaction(input: {
  transaction: { from: Address; to: Address | null; input: Hex; value: bigint };
  safeAddress: Address;
  escrowAddress: Address;
  expectedCalldata: Hex;
}) {
  const { transaction } = input;
  if (
    !transaction.to ||
    !isAddressEqual(transaction.to, input.safeAddress)
  ) {
    throw new Error("Safe 실행 트랜잭션이 설정된 Safe를 호출하지 않았습니다.");
  }
  // The executor must not fund the Safe as part of the call.
  if (transaction.value !== 0n) {
    throw new Error("Safe 실행 트랜잭션이 0이 아닌 ETH를 전송했습니다.");
  }

  let decoded;
  try {
    decoded = decodeFunctionData({
      abi: SAFE_EXECUTION_ABI,
      data: transaction.input,
    });
  } catch {
    throw new Error("Safe 실행 트랜잭션이 execTransaction 호출이 아닙니다.");
  }
  if (decoded.functionName !== "execTransaction") {
    throw new Error("Safe 실행 트랜잭션이 execTransaction 호출이 아닙니다.");
  }

  const [to, value, data, operation] = decoded.args as [
    Address,
    bigint,
    Hex,
    number,
    bigint,
    bigint,
    bigint,
    Address,
    Address,
    Hex,
  ];
  if (!isAddressEqual(to, input.escrowAddress)) {
    throw new Error("Safe가 승인된 에스크로가 아닌 주소를 호출했습니다.");
  }
  if (value !== 0n) {
    throw new Error("Safe 실행이 0이 아닌 ETH를 에스크로로 보냈습니다.");
  }
  // Without this, `data` would be executed in the Safe's storage context and
  // would mean something entirely different from the call we prepared.
  if (Number(operation) !== OPERATION_CALL) {
    throw new Error("Safe 실행이 CALL이 아닌 DELEGATECALL을 사용했습니다.");
  }
  if (data.toLowerCase() !== input.expectedCalldata.toLowerCase()) {
    throw new Error("Safe가 실행한 calldata가 준비된 요청과 다릅니다.");
  }

  return { to, data, operation: Number(operation) };
}

/**
 * Checks the receipt.
 *
 * execTransaction returns a bool. With a non-zero safeTxGas the Safe swallows an
 * inner revert and emits ExecutionFailure while the outer transaction still
 * succeeds, so a successful receipt alone proves nothing about our call.
 * assertEscrowReceipt would already catch that by finding no DisputeResolved,
 * but failing here names the actual cause.
 */
export function assertSafeExecutionReceipt(input: {
  receipt: TransactionReceipt;
  safeAddress: Address;
}) {
  if (input.receipt.status !== "success") {
    throw new Error("Safe 실행 트랜잭션이 revert되었습니다.");
  }

  const safe = getAddress(input.safeAddress);
  let succeeded = false;
  for (const log of input.receipt.logs) {
    if (!isAddressEqual(log.address, safe)) continue;
    try {
      const decoded = decodeEventLog({
        abi: SAFE_EXECUTION_ABI,
        data: log.data,
        topics: log.topics,
        strict: true,
      });
      if (decoded.eventName === "ExecutionFailure") {
        throw new Error("Safe가 실행 실패를 기록했습니다.");
      }
      if (decoded.eventName === "ExecutionSuccess") {
        succeeded = true;
      }
    } catch (error) {
      // Re-throw our own diagnosis; ignore logs this ABI cannot decode.
      if (
        error instanceof Error &&
        error.message === "Safe가 실행 실패를 기록했습니다."
      ) {
        throw error;
      }
    }
  }

  if (!succeeded) {
    throw new Error("영수증에 Safe ExecutionSuccess 이벤트가 없습니다.");
  }
}

export type PendingSafeResolution = {
  id: string;
  expected_event_args: Record<string, unknown> | null;
};

export type SafeResolutionBinding = {
  id: string;
  transactionHash: string;
  blockNumber: string;
  blockHash: string;
};

/**
 * Decides which pending resolve_dispute intent a confirmed DisputeResolved
 * event belongs to.
 *
 * The escrow emits resolutionHash, and the resolution route stored the same
 * value in expected_event_args. It is a hash over a canonical document that
 * includes a fresh UUID nonce, so it identifies exactly one intent -- it cannot
 * collide with another dispute or with an earlier attempt at the same one.
 *
 * Kept free of any database or Next.js import so the matching rule, which is
 * the part worth being sure about, is directly testable.
 */
export function matchSafeDisputeResolutions(
  events: Array<{
    eventName: string;
    args: Record<string, unknown>;
    transactionHash: string;
    blockNumber: bigint;
    blockHash: string;
  }>,
  pending: PendingSafeResolution[],
): SafeResolutionBinding[] {
  const byResolutionHash = new Map<string, string>();
  for (const row of pending) {
    const value = row.expected_event_args?.resolutionHash;
    if (typeof value === "string") {
      byResolutionHash.set(value.toLowerCase(), row.id);
    }
  }

  const bindings: SafeResolutionBinding[] = [];
  const bound = new Set<string>();
  for (const event of events) {
    if (event.eventName !== "DisputeResolved") continue;
    const resolutionHash = event.args.resolutionHash;
    if (typeof resolutionHash !== "string") continue;

    const id = byResolutionHash.get(resolutionHash.toLowerCase());
    // One intent binds once. A second event carrying the same resolutionHash
    // would mean the escrow emitted it twice, which it cannot.
    if (!id || bound.has(id)) continue;

    bound.add(id);
    bindings.push({
      id,
      transactionHash: event.transactionHash.toLowerCase(),
      blockNumber: event.blockNumber.toString(),
      blockHash: event.blockHash.toLowerCase(),
    });
  }

  return bindings;
}
