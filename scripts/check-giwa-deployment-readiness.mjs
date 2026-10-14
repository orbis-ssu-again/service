import { readFile } from "node:fs/promises";
import {
  createPublicClient,
  getAddress,
  http,
  isAddress,
  isHash,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

const RPC_URL =
  process.env.GIWA_SEPOLIA_RPC_URL?.trim() ??
  "https://sepolia-rpc.giwa.io";
const EXPECTED_CHAIN_ID = 91342;
const parameterPath =
  process.argv[2] ?? "ignition/parameters/giwaSepolia.json";

const privateKey = process.env.GIWA_DEPLOYER_PRIVATE_KEY?.trim();
if (!privateKey || !isHash(privateKey)) {
  throw new Error(
    "GIWA_DEPLOYER_PRIVATE_KEY must be supplied locally as one bytes32 value.",
  );
}
const account = privateKeyToAccount(privateKey);
const parameters = JSON.parse(
  await readFile(parameterPath, "utf8"),
).GidanMilestoneEscrowV1Module;
if (!parameters) {
  throw new Error("Missing GidanMilestoneEscrowV1Module parameters.");
}

const roleAddresses = [
  ["initialAdmin", parameters.initialAdmin],
  ["initialArbiter", parameters.initialArbiter],
  ["initialPauser", parameters.initialPauser],
];
for (const [label, value] of roleAddresses) {
  if (
    typeof value !== "string" ||
    value.includes("REPLACE_") ||
    !isAddress(value) ||
    /^0x0{40}$/i.test(value)
  ) {
    throw new Error(`${label} must be a real non-zero Safe address.`);
  }
}
if (
  !isAddress(parameters.dojangVerifier) ||
  !isHash(parameters.dojangAttesterId) ||
  /^0x0{64}$/i.test(parameters.dojangAttesterId)
) {
  throw new Error("Dojang verifier or attester parameters are invalid.");
}

const client = createPublicClient({ transport: http(RPC_URL) });
const chainId = await client.getChainId();
if (chainId !== EXPECTED_CHAIN_ID) {
  throw new Error(
    `RPC chain ID ${chainId} does not match GIWA Sepolia ${EXPECTED_CHAIN_ID}.`,
  );
}
const [deployerBalance, dojangCode, ...roleCodes] = await Promise.all([
  client.getBalance({ address: account.address }),
  client.getCode({ address: getAddress(parameters.dojangVerifier) }),
  ...roleAddresses.map(([, value]) =>
    client.getCode({ address: getAddress(value) }),
  ),
]);
if (!dojangCode || dojangCode === "0x") {
  throw new Error("Configured GIWA Dojang verifier has no runtime code.");
}
for (let index = 0; index < roleCodes.length; index += 1) {
  if (!roleCodes[index] || roleCodes[index] === "0x") {
    throw new Error(
      `${roleAddresses[index][0]} is not a deployed Safe contract.`,
    );
  }
}
if (deployerBalance === 0n) {
  throw new Error("The deployment account has no GIWA Sepolia ETH.");
}

console.log(
  JSON.stringify(
    {
      ready: true,
      chainId,
      deployer: account.address,
      deployerBalanceWei: deployerBalance.toString(),
      roles: Object.fromEntries(
        roleAddresses.map(([label, value]) => [
          label,
          getAddress(value),
        ]),
      ),
      dojangVerifier: getAddress(parameters.dojangVerifier),
      dojangAttesterId: parameters.dojangAttesterId.toLowerCase(),
      parameterPath,
    },
    null,
    2,
  ),
);
