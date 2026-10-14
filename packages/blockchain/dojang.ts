import {
  getAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import {
  createGiwaPublicClient,
  getGiwaRuntimeConfig,
  type DojangAssurance,
  type GiwaRuntimeConfig,
} from "./config";

export const dojangVerifierAbi = [
  {
    type: "function",
    name: "isVerified",
    stateMutability: "view",
    inputs: [
      { name: "primaryAddress", type: "address" },
      { name: "attesterId", type: "bytes32" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

export type DojangVerification = {
  address: Address;
  chainId: number;
  verifierAddress: Address;
  attesterId: Hex;
  assurance: DojangAssurance;
  isVerified: boolean;
  observedBlockNumber: bigint;
  observedBlockHash: Hex | null;
  checkedAt: string;
};

export async function readDojangVerification(
  address: Address,
  options: {
    client?: PublicClient;
    config?: GiwaRuntimeConfig;
  } = {},
): Promise<DojangVerification> {
  const config = options.config ?? getGiwaRuntimeConfig();
  const client = options.client ?? createGiwaPublicClient(config);
  const normalizedAddress = getAddress(address);

  const block = await client.getBlock({ blockTag: "latest" });
  const isVerified = await client.readContract({
    address: config.dojangVerifierAddress,
    abi: dojangVerifierAbi,
    functionName: "isVerified",
    args: [normalizedAddress, config.dojangAttesterId],
    blockNumber: block.number,
  });

  return {
    address: normalizedAddress,
    chainId: config.chainId,
    verifierAddress: config.dojangVerifierAddress,
    attesterId: config.dojangAttesterId,
    assurance: config.dojangAssurance,
    isVerified,
    observedBlockNumber: block.number,
    observedBlockHash: block.hash,
    checkedAt: new Date().toISOString(),
  };
}

export function dojangAssuranceDisplay(
  assurance: DojangAssurance,
  isVerified: boolean,
) {
  if (!isVerified) {
    return "Dojang 검증 필요";
  }

  return assurance === "upbit_korea"
    ? "UPBIT KOREA Verified Address"
    : "Dojang 테스트 검증";
}
