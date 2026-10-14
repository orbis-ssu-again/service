import {
  createPublicClient,
  getAddress,
  http,
  isAddressEqual,
  type Address,
  type PublicClient,
} from "viem";
import { mainnet } from "viem/chains";

export type UpIdResolution = {
  name: `${string}.up.id`;
  address: Address;
  resolvedAt: string;
};

type EnsClient = Pick<PublicClient, "getEnsAddress" | "getEnsName">;

export function createUpIdClient(
  rpcUrl = process.env.UP_ID_ETHEREUM_RPC_URL?.trim(),
) {
  if (!rpcUrl) {
    throw new Error(
      "UP_ID_ETHEREUM_RPC_URL is required for up.id resolution.",
    );
  }

  const parsed = new URL(rpcUrl);
  if (parsed.protocol !== "https:") {
    throw new Error("UP_ID_ETHEREUM_RPC_URL must use HTTPS.");
  }

  return createPublicClient({
    chain: mainnet,
    transport: http(parsed.toString(), {
      retryCount: 2,
      timeout: 10_000,
    }),
  });
}

export async function resolveUpIdForAddress(
  address: Address,
  client: EnsClient = createUpIdClient(),
): Promise<UpIdResolution | null> {
  const normalizedAddress = getAddress(address);
  const reverseName = await client.getEnsName({
    address: normalizedAddress,
    strict: true,
  });

  if (!reverseName) {
    return null;
  }

  const normalizedName = reverseName.toLowerCase();
  if (
    !normalizedName.endsWith(".up.id") ||
    normalizedName === "up.id"
  ) {
    return null;
  }

  const forwardAddress = await client.getEnsAddress({
    name: normalizedName,
    coinType: 60n,
  });

  if (
    !forwardAddress ||
    !isAddressEqual(forwardAddress, normalizedAddress)
  ) {
    return null;
  }

  return {
    name: normalizedName as `${string}.up.id`,
    address: normalizedAddress,
    resolvedAt: new Date().toISOString(),
  };
}
