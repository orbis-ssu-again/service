import {
  createPublicClient,
  defineChain,
  getAddress,
  http,
  isAddress,
  isHash,
  type Address,
  type Hex,
} from "viem";

export const GIWA_SEPOLIA_CHAIN_ID = 91342;
export const GIWA_SEPOLIA_RPC_URL = "https://sepolia-rpc.giwa.io";
export const GIWA_SEPOLIA_FLASHBLOCKS_RPC_URL =
  "https://sepolia-rpc-flashblocks.giwa.io";
export const GIWA_SEPOLIA_EXPLORER_URL =
  "https://sepolia-explorer.giwa.io";
export const GIWA_SEPOLIA_FAUCET_URL = "https://faucet.giwa.io";
export const GIWA_SEPOLIA_NETWORK_NAME = "GIWA Sepolia";

export const giwaSepolia = defineChain({
  id: GIWA_SEPOLIA_CHAIN_ID,
  name: "GIWA Sepolia",
  nativeCurrency: {
    name: "Ether",
    symbol: "ETH",
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: [GIWA_SEPOLIA_RPC_URL],
    },
  },
  blockExplorers: {
    default: {
      name: "GIWA Sepolia Explorer",
      url: GIWA_SEPOLIA_EXPLORER_URL,
    },
  },
  testnet: true,
});

export type DojangAssurance =
  | "testnet_faucet"
  | "upbit_korea";

export type GiwaRuntimeConfig = {
  chainId: typeof GIWA_SEPOLIA_CHAIN_ID;
  rpcUrl: string;
  flashblocksRpcUrl: string;
  explorerUrl: string;
  dojangVerifierAddress: Address;
  dojangAttesterId: Hex;
  dojangAssurance: DojangAssurance;
  escrowAddress: Address | null;
};

export function getGiwaRuntimeConfig(
  environment: Record<string, string | undefined> = process.env,
): GiwaRuntimeConfig {
  const configuredChainId = Number(
    environment.NEXT_PUBLIC_GIWA_CHAIN_ID ?? GIWA_SEPOLIA_CHAIN_ID,
  );

  if (configuredChainId !== GIWA_SEPOLIA_CHAIN_ID) {
    throw new Error(
      `GIDAN supports only GIWA Sepolia chain ID ${GIWA_SEPOLIA_CHAIN_ID}.`,
    );
  }

  const assurance =
    environment.NEXT_PUBLIC_GIWA_DOJANG_ASSURANCE?.trim() ??
    "testnet_faucet";
  if (!["testnet_faucet", "upbit_korea"].includes(assurance)) {
    throw new Error("GIWA Dojang assurance label is invalid.");
  }

  const verifier = requiredEnvironmentAddress(
    environment,
    "NEXT_PUBLIC_GIWA_DOJANG_VERIFIER_ADDRESS",
  );
  const attester = environment.NEXT_PUBLIC_GIWA_DOJANG_ATTESTER_ID?.trim();
  if (!attester || !isHash(attester)) {
    throw new Error(
      "NEXT_PUBLIC_GIWA_DOJANG_ATTESTER_ID must be a bytes32 value.",
    );
  }

  const escrowValue =
    environment.NEXT_PUBLIC_GIDAN_ESCROW_ADDRESS?.trim() ?? "";
  const escrowAddress = escrowValue
    ? normalizeAddress(escrowValue, "NEXT_PUBLIC_GIDAN_ESCROW_ADDRESS")
    : null;

  return {
    chainId: GIWA_SEPOLIA_CHAIN_ID,
    rpcUrl: validatedUrl(
      environment.NEXT_PUBLIC_GIWA_RPC_URL ?? GIWA_SEPOLIA_RPC_URL,
      "NEXT_PUBLIC_GIWA_RPC_URL",
    ),
    flashblocksRpcUrl: validatedUrl(
      environment.NEXT_PUBLIC_GIWA_FLASHBLOCKS_RPC_URL ??
        GIWA_SEPOLIA_FLASHBLOCKS_RPC_URL,
      "NEXT_PUBLIC_GIWA_FLASHBLOCKS_RPC_URL",
    ),
    explorerUrl: validatedUrl(
      environment.NEXT_PUBLIC_GIWA_EXPLORER_URL ??
        GIWA_SEPOLIA_EXPLORER_URL,
      "NEXT_PUBLIC_GIWA_EXPLORER_URL",
    ),
    dojangVerifierAddress: verifier,
    dojangAttesterId: attester,
    dojangAssurance: assurance as DojangAssurance,
    escrowAddress,
  };
}

export function createGiwaPublicClient(config = getGiwaRuntimeConfig()) {
  return createPublicClient({
    chain: {
      ...giwaSepolia,
      rpcUrls: {
        default: {
          http: [config.rpcUrl],
        },
      },
    },
    transport: http(config.rpcUrl, {
      retryCount: 2,
      timeout: 10_000,
    }),
  });
}

export function createGiwaFlashblocksClient(
  config = getGiwaRuntimeConfig(),
) {
  return createPublicClient({
    chain: {
      ...giwaSepolia,
      rpcUrls: {
        default: {
          http: [config.flashblocksRpcUrl],
        },
      },
    },
    transport: http(config.flashblocksRpcUrl, {
      retryCount: 1,
      timeout: 5_000,
    }),
  });
}

export function giwaExplorerTransactionUrl(
  transactionHash: Hex,
  config = getGiwaRuntimeConfig(),
) {
  if (!isHash(transactionHash)) {
    throw new Error("Transaction hash must be bytes32.");
  }

  return `${config.explorerUrl.replace(/\/$/, "")}/tx/${transactionHash}`;
}

function requiredEnvironmentAddress(
  environment: Record<string, string | undefined>,
  name: string,
) {
  const value = environment[name]?.trim();
  if (!value) {
    throw new Error(`${name} environment variable is required.`);
  }

  return normalizeAddress(value, name);
}

function normalizeAddress(value: string, name: string) {
  if (!isAddress(value)) {
    throw new Error(`${name} must be an EVM address.`);
  }

  return getAddress(value);
}

function validatedUrl(value: string, name: string) {
  let parsed: URL;

  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name} must be a URL.`);
  }

  if (parsed.protocol !== "https:" && parsed.hostname !== "127.0.0.1") {
    throw new Error(`${name} must use HTTPS.`);
  }

  return parsed.toString().replace(/\/$/, "");
}
