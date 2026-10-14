// Registers a deployed GidanMilestoneEscrowV1 as the single approved active
// deployment in public.blockchain_contracts.
//
// Nothing else in the repository writes this row, yet prepare, confirm, the
// indexer and the E2E audit all refuse to run without it. Deploying the
// contract and setting Vercel variables is therefore not enough on its own:
// every on-chain action fails with "Approved active escrow deployment is
// missing" until this script has run.
//
// Usage:
//   node scripts/register-giwa-deployment.mjs --address 0x... [options]
//
// Options:
//   --address <0x...>   Escrow address. Defaults to NEXT_PUBLIC_GIDAN_ESCROW_ADDRESS.
//   --block <n>         Deployment block. Discovered by binary search if omitted.
//                       Prefer passing it explicitly from the Ignition
//                       deployment journal: eth_getCode against historical
//                       state is only trustworthy on an archive node, and a
//                       pruning node can report the wrong block. The indexer
//                       replays from this block, so an inflated value silently
//                       skips events.
//   --version <text>    Deployment version label. Defaults to "v1".
//   --commit <sha>      Source commit. Defaults to the current git HEAD.
//   --dry-run           Verify everything and print the row without writing.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { createPublicClient, getAddress, http } from "viem";
import escrowAbi from "../packages/blockchain/abi/GidanMilestoneEscrowV1.json" with {
  type: "json",
};

const GIWA_SEPOLIA_CHAIN_ID = 91342;
const CONTRACT_NAME = "GidanMilestoneEscrowV1";

const run = promisify(execFile);
const argumentsList = process.argv.slice(2);
const dryRun = argumentsList.includes("--dry-run");

function option(name) {
  const index = argumentsList.indexOf(`--${name}`);
  if (index === -1) {
    return null;
  }

  const value = argumentsList[index + 1];
  return value && !value.startsWith("--") ? value : null;
}

function requiredEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Environment variable ${name} is required.`);
  }

  return value;
}

async function currentCommitSha() {
  const { stdout } = await run("git", ["rev-parse", "HEAD"]);
  return stdout.trim();
}

/**
 * Finds the first block whose state already contains the contract's runtime
 * code. eth_getCode is evaluated against historical state, so the lowest block
 * that returns code is the deployment block.
 */
async function discoverDeploymentBlock(client, address) {
  const latest = await client.getBlockNumber();
  if ((await client.getCode({ address, blockNumber: latest })) === "0x") {
    throw new Error("Address has no runtime code at the latest block.");
  }

  let low = 0n;
  let high = latest;
  while (low < high) {
    const middle = low + (high - low) / 2n;
    const code = await client.getCode({ address, blockNumber: middle });
    if (code && code !== "0x") {
      high = middle;
    } else {
      low = middle + 1n;
    }
  }

  return low;
}

const addressInput =
  option("address") ?? process.env.NEXT_PUBLIC_GIDAN_ESCROW_ADDRESS?.trim();
if (!addressInput) {
  throw new Error(
    "Escrow address is required. Pass --address or set NEXT_PUBLIC_GIDAN_ESCROW_ADDRESS.",
  );
}

const contractAddress = getAddress(addressInput);
const version = option("version") ?? "v1";
const sourceCommit = (option("commit") ?? (await currentCommitSha())).toLowerCase();
if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(sourceCommit)) {
  throw new Error(`Source commit is not a valid git SHA: ${sourceCommit}`);
}

const rpcUrl =
  process.env.INDEXER_RPC_URL?.trim() ??
  process.env.NEXT_PUBLIC_GIWA_RPC_URL?.trim() ??
  "https://sepolia-rpc.giwa.io";
const explorerBaseUrl = (
  process.env.NEXT_PUBLIC_GIWA_EXPLORER_URL ??
  "https://sepolia-explorer.giwa.io"
).replace(/\/$/, "");

const client = createPublicClient({ transport: http(rpcUrl) });
const chainId = await client.getChainId();
if (chainId !== GIWA_SEPOLIA_CHAIN_ID) {
  throw new Error(
    `Configured RPC reports chain ${chainId}, expected GIWA Sepolia ${GIWA_SEPOLIA_CHAIN_ID}.`,
  );
}

if ((await client.getCode({ address: contractAddress })) === "0x") {
  throw new Error(`No runtime code at ${contractAddress} on chain ${chainId}.`);
}

// Confirm the address really is this contract before approving it, so a typo
// cannot register an unrelated deployment as the escrow of record.
const probes = await Promise.all([
  client.readContract({
    abi: escrowAbi,
    address: contractAddress,
    functionName: "DEFAULT_ADMIN_ROLE",
  }),
  client.readContract({
    abi: escrowAbi,
    address: contractAddress,
    functionName: "ARBITER_ROLE",
  }),
  client.readContract({
    abi: escrowAbi,
    address: contractAddress,
    functionName: "dojangVerifier",
  }),
  client.readContract({
    abi: escrowAbi,
    address: contractAddress,
    functionName: "dojangAttesterId",
  }),
]);
const [defaultAdminRole, arbiterRole, dojangVerifier, dojangAttesterId] = probes;

const configuredVerifier =
  process.env.NEXT_PUBLIC_GIWA_DOJANG_VERIFIER_ADDRESS?.trim();
if (
  configuredVerifier &&
  getAddress(configuredVerifier) !== getAddress(dojangVerifier)
) {
  throw new Error(
    `Deployed Dojang verifier ${dojangVerifier} does not match NEXT_PUBLIC_GIWA_DOJANG_VERIFIER_ADDRESS ${configuredVerifier}.`,
  );
}

const configuredAttesterId =
  process.env.NEXT_PUBLIC_GIWA_DOJANG_ATTESTER_ID?.trim();
if (
  configuredAttesterId &&
  configuredAttesterId.toLowerCase() !== String(dojangAttesterId).toLowerCase()
) {
  throw new Error(
    `Deployed Dojang attester ID ${dojangAttesterId} does not match NEXT_PUBLIC_GIWA_DOJANG_ATTESTER_ID ${configuredAttesterId}.`,
  );
}

const blockOption = option("block");
const deployedBlockNumber = blockOption
  ? BigInt(blockOption)
  : await discoverDeploymentBlock(client, contractAddress);

// The claimed block must be the exact boundary: code present at it, absent
// immediately before. A pruning node that answers historical reads with "0x"
// fails here instead of registering a block the indexer would replay from.
const codeAtBlock = await client.getCode({
  address: contractAddress,
  blockNumber: deployedBlockNumber,
});
if (!codeAtBlock || codeAtBlock === "0x") {
  throw new Error(
    `No runtime code at block ${deployedBlockNumber}; it is not the deployment block.`,
  );
}
if (deployedBlockNumber > 0n) {
  const codeBefore = await client.getCode({
    address: contractAddress,
    blockNumber: deployedBlockNumber - 1n,
  });
  if (codeBefore && codeBefore !== "0x") {
    throw new Error(
      `Runtime code already exists at block ${deployedBlockNumber - 1n}; the deployment block is earlier than ${deployedBlockNumber}.`,
    );
  }
}

const row = {
  chain_id: GIWA_SEPOLIA_CHAIN_ID,
  name: CONTRACT_NAME,
  version,
  address: contractAddress.toLowerCase(),
  source_commit_sha: sourceCommit,
  deployed_block_number: Number(deployedBlockNumber),
  explorer_url: `${explorerBaseUrl}/address/${contractAddress}`,
  is_active: true,
};

if (dryRun) {
  console.log(
    JSON.stringify(
      {
        dryRun: true,
        chainId,
        rpcUrl,
        defaultAdminRole,
        arbiterRole,
        dojangVerifier: getAddress(dojangVerifier),
        dojangAttesterId,
        row,
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

const admin = createClient(
  requiredEnvironment("NEXT_PUBLIC_SUPABASE_URL"),
  requiredEnvironment("SUPABASE_SECRET_KEY"),
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  },
);

// Exactly one deployment may be active per chain and contract name, because
// every reader selects on is_active with maybeSingle().
const { error: deactivateError } = await admin
  .from("blockchain_contracts")
  .update({ is_active: false, updated_at: new Date().toISOString() })
  .eq("chain_id", GIWA_SEPOLIA_CHAIN_ID)
  .eq("name", CONTRACT_NAME)
  .eq("is_active", true)
  .neq("address", row.address);
if (deactivateError) {
  throw new Error(
    `Cannot retire previous active deployments: ${deactivateError.message}`,
  );
}

const { data, error } = await admin
  .from("blockchain_contracts")
  .upsert(row, { onConflict: "chain_id,address" })
  .select("id, address, version, deployed_block_number, is_active")
  .single();
if (error) {
  throw new Error(`Cannot register deployment: ${error.message}`);
}

console.log(
  JSON.stringify(
    {
      registered: true,
      chainId,
      contract: data,
      explorerUrl: row.explorer_url,
      sourceCommit,
    },
    null,
    2,
  ),
);
