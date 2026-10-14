import { spawnSync } from "node:child_process";

const tasks = [
  {
    label: "ESLint",
    args: [
      "./node_modules/eslint/bin/eslint.js",
      ".",
      "--ignore-pattern",
      ".next",
    ],
  },
  {
    label: "domain tests",
    args: [
      "--experimental-strip-types",
      "--loader",
      "./tests/ts-extension-loader.mjs",
      "--test",
      "tests/domain.test.ts",
    ],
  },
  {
    label: "authentication tests",
    args: [
      "--experimental-strip-types",
      "--loader",
      "./tests/ts-extension-loader.mjs",
      "--test",
      "tests/github-auth.test.ts",
    ],
  },
  {
    label: "blockchain adapter tests",
    args: [
      "--experimental-strip-types",
      "--loader",
      "./tests/ts-extension-loader.mjs",
      "--test",
      "tests/blockchain.test.ts",
    ],
  },
  {
    label: "evaluation tests",
    args: [
      "--experimental-strip-types",
      "--loader",
      "./tests/ts-extension-loader.mjs",
      "--test",
      "tests/evaluation.test.ts",
    ],
  },
  {
    label: "contract tests",
    args: ["./node_modules/hardhat/dist/src/cli.js", "test", "nodejs"],
  },
  {
    label: "ABI freshness",
    args: ["scripts/export-contract-abi.mjs", "--check"],
  },
  {
    label: "production build",
    args: ["./node_modules/next/dist/bin/next", "build"],
  },
];

for (const task of tasks) {
  console.log(`\n[verify] ${task.label}`);
  const result = spawnSync(process.execPath, task.args, {
    cwd: process.cwd(),
    env: process.env,
    stdio: "inherit",
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

console.log("\n[verify] all checks passed");
