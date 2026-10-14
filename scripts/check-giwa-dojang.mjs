import {
  createPublicClient,
  getAddress,
  http,
  parseAbi,
  zeroAddress,
} from "viem";

const rpcUrl =
  process.env.GIWA_SEPOLIA_RPC_URL ?? "https://sepolia-rpc.giwa.io";
const verifierAddress = getAddress(
  process.env.GIWA_DOJANG_VERIFIER_ADDRESS ??
    process.env.NEXT_PUBLIC_GIWA_DOJANG_VERIFIER_ADDRESS ??
    "0xd5077b67dcb56caC8b270C7788FC3E6ee03F17B9",
);
const attesterId =
  process.env.GIWA_DOJANG_ATTESTER_ID ??
  process.env.NEXT_PUBLIC_GIWA_DOJANG_ATTESTER_ID ??
  "0xaa92f8c143657dde575de430aecaea6ca91f2e6072339b16932d426895d8d678";

if (!/^0x[0-9a-fA-F]{64}$/.test(attesterId)) {
  throw new Error("GIWA Dojang attester ID must be bytes32.");
}

const client = createPublicClient({ transport: http(rpcUrl) });
const chainId = await client.getChainId();
if (chainId !== 91342) {
  throw new Error(`Expected GIWA Sepolia chain ID 91342, received ${chainId}`);
}
const bytecode = await client.getCode({ address: verifierAddress });

if (bytecode === undefined || bytecode === "0x") {
  throw new Error(`No contract code at ${verifierAddress}`);
}

const isVerified = await client.readContract({
  address: verifierAddress,
  abi: parseAbi([
    "function isVerified(address addr, bytes32 attesterId) view returns (bool)",
  ]),
  functionName: "isVerified",
  args: [zeroAddress, attesterId],
});

console.log(
  JSON.stringify(
    {
      rpcUrl,
      chainId,
      verifierAddress,
      attesterId,
      runtimeCodeBytes: (bytecode.length - 2) / 2,
      zeroAddressVerified: isVerified,
    },
    null,
    2,
  ),
);
