import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const artifactPath = path.join(
  projectRoot,
  "artifacts",
  "contracts",
  "GidanMilestoneEscrowV1.sol",
  "GidanMilestoneEscrowV1.json",
);
const outputDirectory = path.join(
  projectRoot,
  "packages",
  "blockchain",
  "abi",
);
const outputPath = path.join(
  outputDirectory,
  "GidanMilestoneEscrowV1.json",
);

const artifact = JSON.parse(await readFile(artifactPath, "utf8"));

if (!Array.isArray(artifact.abi)) {
  throw new Error(`No ABI found in ${artifactPath}`);
}

const serializedAbi = `${JSON.stringify(artifact.abi, null, 2)}\n`;

if (process.argv.includes("--check")) {
  const existingAbi = await readFile(outputPath, "utf8").catch(() => "");
  if (existingAbi.replaceAll("\r\n", "\n") !== serializedAbi) {
    throw new Error(
      "Exported ABI is stale. Run `pnpm run contracts:export-abi`.",
    );
  }
  console.log(`ABI is current: ${outputPath}`);
} else {
  await mkdir(outputDirectory, { recursive: true });
  await writeFile(outputPath, serializedAbi);
  console.log(`Exported ${artifact.contractName} ABI to ${outputPath}`);
}
