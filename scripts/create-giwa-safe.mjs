/**
 * Create the GIDAN Safe on GIWA Sepolia.
 *
 * GidanMilestoneEscrowV1 takes initialAdmin, initialArbiter and initialPauser,
 * and check-giwa-deployment-readiness.mjs refuses any of them that is not a
 * deployed contract. So a Safe has to exist before the escrow can be deployed at
 * all.
 *
 * This script only creates it. Owners and threshold come from the command line
 * and are never guessed: the arbiter role settles disputes and moves escrowed
 * funds, so who holds it is a decision, not a default.
 *
 * Usage:
 *   node scripts/create-giwa-safe.mjs --owners 0xabc,0xdef --threshold 2
 *   node scripts/create-giwa-safe.mjs --owners 0xabc --threshold 1 --salt 1
 *
 * Requires GIWA_DEPLOYER_PRIVATE_KEY. Prints the Safe address to stdout.
 */
import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  getAddress,
  http,
  isAddress,
  isHash,
  parseAbi,
  zeroAddress,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

const RPC_URL =
  process.env.GIWA_SEPOLIA_RPC_URL?.trim() ?? "https://sepolia-rpc.giwa.io";
const EXPECTED_CHAIN_ID = 91342;

// Canonical Safe v1.4.1 deployments. Verified present on GIWA Sepolia before
// this script was written; the script re-checks so a missing one fails loudly
// instead of producing a proxy pointing at nothing.
const SAFE_PROXY_FACTORY = "0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67";
const SAFE_L2_SINGLETON = "0x29fcB43b46531BcA003ddC8FCB67FFE91900C762";
const FALLBACK_HANDLER = "0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99";

const SAFE_ABI = parseAbi([
  "function setup(address[] _owners, uint256 _threshold, address to, bytes data, address fallbackHandler, address paymentToken, uint256 payment, address paymentReceiver)",
  "function getOwners() view returns (address[])",
  "function getThreshold() view returns (uint256)",
]);
const FACTORY_ABI = parseAbi([
  "function createProxyWithNonce(address _singleton, bytes initializer, uint256 saltNonce) returns (address proxy)",
  "event ProxyCreation(address indexed proxy, address singleton)",
]);

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

const privateKey = process.env.GIWA_DEPLOYER_PRIVATE_KEY?.trim();
if (!privateKey || !isHash(privateKey)) {
  throw new Error(
    "GIWA_DEPLOYER_PRIVATE_KEY must be supplied locally as one bytes32 value.",
  );
}
const account = privateKeyToAccount(privateKey);

const owners = (argument("owners") ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
if (owners.length === 0) {
  throw new Error("--owners requires at least one address.");
}
for (const owner of owners) {
  if (!isAddress(owner)) {
    throw new Error(`Owner ${owner} is not a valid address.`);
  }
}
const checksummedOwners = owners.map((owner) => getAddress(owner));
if (new Set(checksummedOwners).size !== checksummedOwners.length) {
  throw new Error("Duplicate owner addresses.");
}

const threshold = Number(argument("threshold"));
if (
  !Number.isSafeInteger(threshold) ||
  threshold < 1 ||
  threshold > checksummedOwners.length
) {
  throw new Error(
    `--threshold must be between 1 and ${checksummedOwners.length}.`,
  );
}

const saltNonce = BigInt(argument("salt") ?? "0");

const publicClient = createPublicClient({ transport: http(RPC_URL) });
const chainId = await publicClient.getChainId();
if (chainId !== EXPECTED_CHAIN_ID) {
  throw new Error(
    `RPC chain ID ${chainId} does not match GIWA Sepolia ${EXPECTED_CHAIN_ID}.`,
  );
}

for (const [label, address] of [
  ["Safe proxy factory", SAFE_PROXY_FACTORY],
  ["Safe L2 singleton", SAFE_L2_SINGLETON],
  ["Fallback handler", FALLBACK_HANDLER],
]) {
  const code = await publicClient.getCode({ address: getAddress(address) });
  if (!code || code === "0x") {
    throw new Error(`${label} ${address} has no runtime code on this chain.`);
  }
}

const balance = await publicClient.getBalance({ address: account.address });
if (balance === 0n) {
  throw new Error("The deployment account has no GIWA Sepolia ETH.");
}

const initializer = encodeFunctionData({
  abi: SAFE_ABI,
  functionName: "setup",
  args: [
    checksummedOwners,
    BigInt(threshold),
    zeroAddress,
    "0x",
    getAddress(FALLBACK_HANDLER),
    zeroAddress,
    0n,
    zeroAddress,
  ],
});

const chain = {
  id: EXPECTED_CHAIN_ID,
  name: "GIWA Sepolia",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
};
const walletClient = createWalletClient({
  account,
  chain,
  transport: http(RPC_URL),
});

console.log(`deployer:  ${account.address}`);
console.log(`owners:    ${checksummedOwners.join(", ")}`);
console.log(`threshold: ${threshold} of ${checksummedOwners.length}`);

const hash = await walletClient.writeContract({
  address: getAddress(SAFE_PROXY_FACTORY),
  abi: FACTORY_ABI,
  functionName: "createProxyWithNonce",
  args: [getAddress(SAFE_L2_SINGLETON), initializer, saltNonce],
});
console.log(`tx:        ${hash}`);

const receipt = await publicClient.waitForTransactionReceipt({ hash });
if (receipt.status !== "success") {
  throw new Error("Safe creation transaction reverted.");
}

const creation = receipt.logs.find(
  (log) =>
    getAddress(log.address) === getAddress(SAFE_PROXY_FACTORY) &&
    log.topics.length === 2,
);
if (!creation) {
  throw new Error("ProxyCreation event was not found in the receipt.");
}
const safeAddress = getAddress(`0x${creation.topics[1].slice(-40)}`);

// Read the Safe back rather than trusting the event: the whole point is that
// this address ends up holding arbitration authority.
const [onchainOwners, onchainThreshold] = await Promise.all([
  publicClient.readContract({
    address: safeAddress,
    abi: SAFE_ABI,
    functionName: "getOwners",
  }),
  publicClient.readContract({
    address: safeAddress,
    abi: SAFE_ABI,
    functionName: "getThreshold",
  }),
]);
const expected = new Set(checksummedOwners.map((owner) => owner.toLowerCase()));
const actual = new Set(
  onchainOwners.map((owner) => owner.toLowerCase()),
);
if (
  expected.size !== actual.size ||
  [...expected].some((owner) => !actual.has(owner))
) {
  throw new Error("Deployed Safe owners do not match the requested owners.");
}
if (Number(onchainThreshold) !== threshold) {
  throw new Error(
    `Deployed Safe threshold ${onchainThreshold} does not match ${threshold}.`,
  );
}

console.log(`block:     ${receipt.blockNumber}`);
console.log(`safe:      ${safeAddress}`);
