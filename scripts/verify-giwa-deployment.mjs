/**
 * Publish the deployed escrow's source on the GIWA Sepolia Blockscout explorer.
 *
 * `hardhat ignition verify` does not work here. It compares the artifact's
 * deployedBytecode to the on-chain code byte for byte, but
 * GidanMilestoneEscrowV1 declares `dojangVerifier` and `dojangAttesterId` as
 * immutable, and Solidity substitutes immutables into the runtime code at
 * construction. The artifact carries zeroes where those values go, so the
 * comparison always fails with "bytecode does not match" even for a perfectly
 * good deployment. (Confirmed by diffing the two: every differing byte is inside
 * one of those two immutables.)
 *
 * Blockscout's standard-json route does the right thing -- it recompiles from
 * the exact solc input and accounts for immutables -- so this submits the
 * build-info Ignition recorded at deploy time. That input is the authority: it
 * contains the same compiler version, optimizer runs and EVM version that
 * produced the deployed bytecode, so verification cannot silently succeed
 * against a different build than the one deployed.
 *
 * Usage:
 *   node scripts/verify-giwa-deployment.mjs [--address 0x...] [--deployment chain-91342]
 *
 * Defaults --address to NEXT_PUBLIC_GIDAN_ESCROW_ADDRESS.
 */
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

const EXPLORER_API = "https://sepolia-explorer.giwa.io/api/v2";
const CONTRACT_PATH = "contracts/GidanMilestoneEscrowV1.sol";
const CONTRACT_NAME = "GidanMilestoneEscrowV1";
const LICENSE = "mit";

function option(name) {
  const index = process.argv.indexOf(`--${name}`);
  const value = process.argv[index + 1];
  return index === -1 || !value || value.startsWith("--") ? null : value;
}

const address = option("address") ?? process.env.NEXT_PUBLIC_GIDAN_ESCROW_ADDRESS?.trim();
if (!address || !/^0x[0-9a-fA-F]{40}$/.test(address)) {
  throw new Error(
    "--address, or NEXT_PUBLIC_GIDAN_ESCROW_ADDRESS, must be a contract address.",
  );
}

const deploymentId = option("deployment") ?? "chain-91342";
const buildInfoDirectory = path.join(
  "ignition",
  "deployments",
  deploymentId,
  "build-info",
);
const buildInfoFiles = (await readdir(buildInfoDirectory)).filter((name) =>
  name.endsWith(".json"),
);
if (buildInfoFiles.length !== 1) {
  throw new Error(
    `Expected exactly one build-info file in ${buildInfoDirectory}, found ${buildInfoFiles.length}.`,
  );
}

const buildInfo = JSON.parse(
  await readFile(path.join(buildInfoDirectory, buildInfoFiles[0]), "utf8"),
);
const standardInput = buildInfo.input;
const solcLongVersion = buildInfo.solcLongVersion;
if (!standardInput || !solcLongVersion) {
  throw new Error("Ignition build-info is missing the solc input or version.");
}

console.log(`address:  ${address}`);
console.log(`compiler: v${solcLongVersion}`);
console.log(`optimizer:`, standardInput.settings?.optimizer);

const already = await fetch(`${EXPLORER_API}/smart-contracts/${address}`).then(
  (response) => (response.ok ? response.json() : null),
);
if (already?.is_verified) {
  console.log("already verified; nothing to do");
  process.exit(0);
}

const form = new FormData();
form.append("compiler_version", `v${solcLongVersion}`);
form.append("license_type", LICENSE);
form.append("contract_name", `${CONTRACT_PATH}:${CONTRACT_NAME}`);
form.append("autodetect_constructor_args", "true");
form.append(
  "files[0]",
  new Blob([JSON.stringify(standardInput)], { type: "application/json" }),
  "standard-input.json",
);

const submission = await fetch(
  `${EXPLORER_API}/smart-contracts/${address}/verification/via/standard-input`,
  { method: "POST", body: form },
);
const submissionBody = await submission.text();
if (!submission.ok) {
  throw new Error(`Explorer rejected the submission: ${submissionBody}`);
}
console.log(`submitted: ${submissionBody}`);

for (let attempt = 0; attempt < 12; attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 10_000));
  const state = await fetch(`${EXPLORER_API}/smart-contracts/${address}`).then(
    (response) => (response.ok ? response.json() : null),
  );
  if (state?.is_verified) {
    // A partial match means the metadata differed, which would mean the source
    // on the explorer is not provably the source that was deployed.
    if (state.is_partially_verified) {
      throw new Error("Explorer reports only a partial match.");
    }
    console.log(
      JSON.stringify(
        {
          verified: true,
          name: state.name,
          compiler: state.compiler_version,
          optimizationRuns: state.optimization_runs,
          evmVersion: state.evm_version,
          url: `https://sepolia-explorer.giwa.io/address/${address}?tab=contract`,
        },
        null,
        2,
      ),
    );
    process.exit(0);
  }
  console.log(`  waiting (${attempt + 1}/12)`);
}

throw new Error("Verification did not complete in time.");
