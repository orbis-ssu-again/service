import { createHash, randomBytes } from "node:crypto";
import {
  getAddress,
  isAddressEqual,
  type Address,
  type Hex,
} from "viem";

export const SIWE_VERSION = "1";
export const SIWE_NONCE_TTL_MS = 5 * 60 * 1000;
export const SIWE_CLOCK_SKEW_MS = 60 * 1000;
export const SIWE_STATEMENT =
  "GIDAN 계정에 이 지갑을 연결합니다. 이 서명은 트랜잭션을 전송하지 않습니다.";

const NONCE_PATTERN = /^[A-Za-z0-9]{8,64}$/;

export type SiweMessageFields = {
  domain: string;
  address: Address;
  statement: string;
  uri: string;
  version: typeof SIWE_VERSION;
  chainId: number;
  nonce: string;
  issuedAt: string;
  expirationTime: string;
};

export type SiweVerificationExpectation = {
  domain: string;
  uri: string;
  chainId: number;
  nonceHash: string;
  now?: Date;
};

export type SiweSignatureVerifier = (input: {
  address: Address;
  message: string;
  signature: Hex;
}) => Promise<boolean>;

export class SiweValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SiweValidationError";
  }
}

export function createSiweNonce() {
  return randomBytes(16).toString("hex");
}

export function hashSiweNonce(nonce: string) {
  return createHash("sha256").update(nonce, "utf8").digest("hex");
}

export function buildSiweMessage(
  input: Omit<SiweMessageFields, "version"> & {
    version?: typeof SIWE_VERSION;
  },
) {
  const fields: SiweMessageFields = {
    ...input,
    address: getAddress(input.address),
    version: SIWE_VERSION,
  };

  validateDomain(fields.domain);
  validateUri(fields.uri);
  validateStatement(fields.statement);
  validateNonce(fields.nonce);
  validateDate(fields.issuedAt, "Issued At");
  validateDate(fields.expirationTime, "Expiration Time");

  if (!Number.isSafeInteger(fields.chainId) || fields.chainId <= 0) {
    throw new SiweValidationError("Chain ID must be a positive integer.");
  }

  return [
    `${fields.domain} wants you to sign in with your Ethereum account:`,
    fields.address,
    "",
    fields.statement,
    "",
    `URI: ${fields.uri}`,
    `Version: ${fields.version}`,
    `Chain ID: ${fields.chainId}`,
    `Nonce: ${fields.nonce}`,
    `Issued At: ${fields.issuedAt}`,
    `Expiration Time: ${fields.expirationTime}`,
  ].join("\n");
}

export function parseSiweMessage(message: string): SiweMessageFields {
  const lines = message.split("\n");

  if (lines.length !== 11) {
    throw new SiweValidationError("SIWE message has an invalid line count.");
  }

  const domainSuffix =
    " wants you to sign in with your Ethereum account:";
  if (!lines[0].endsWith(domainSuffix)) {
    throw new SiweValidationError("SIWE domain header is invalid.");
  }

  if (lines[2] !== "" || lines[4] !== "") {
    throw new SiweValidationError("SIWE message separators are invalid.");
  }

  const fields: SiweMessageFields = {
    domain: lines[0].slice(0, -domainSuffix.length),
    address: getAddress(lines[1]),
    statement: lines[3],
    uri: readField(lines[5], "URI"),
    version: readField(lines[6], "Version") as typeof SIWE_VERSION,
    chainId: Number(readField(lines[7], "Chain ID")),
    nonce: readField(lines[8], "Nonce"),
    issuedAt: readField(lines[9], "Issued At"),
    expirationTime: readField(lines[10], "Expiration Time"),
  };

  validateDomain(fields.domain);
  validateUri(fields.uri);
  validateStatement(fields.statement);
  validateNonce(fields.nonce);
  validateDate(fields.issuedAt, "Issued At");
  validateDate(fields.expirationTime, "Expiration Time");

  if (fields.version !== SIWE_VERSION) {
    throw new SiweValidationError("Only SIWE version 1 is supported.");
  }

  if (!Number.isSafeInteger(fields.chainId) || fields.chainId <= 0) {
    throw new SiweValidationError("SIWE chain ID is invalid.");
  }

  return fields;
}

export async function verifySiweMessage(
  message: string,
  signature: Hex,
  expected: SiweVerificationExpectation,
  verifySignature: SiweSignatureVerifier,
) {
  const fields = parseSiweMessage(message);
  const now = expected.now ?? new Date();
  const issuedAt = new Date(fields.issuedAt);
  const expirationTime = new Date(fields.expirationTime);

  if (fields.domain !== expected.domain) {
    throw new SiweValidationError("SIWE domain does not match this app.");
  }

  if (fields.uri !== expected.uri) {
    throw new SiweValidationError("SIWE URI does not match this app.");
  }

  if (fields.chainId !== expected.chainId) {
    throw new SiweValidationError("SIWE chain ID is not GIWA Sepolia.");
  }

  if (fields.statement !== SIWE_STATEMENT) {
    throw new SiweValidationError("SIWE statement is not recognized.");
  }

  if (hashSiweNonce(fields.nonce) !== expected.nonceHash) {
    throw new SiweValidationError("SIWE nonce does not match.");
  }

  if (issuedAt.getTime() > now.getTime() + SIWE_CLOCK_SKEW_MS) {
    throw new SiweValidationError("SIWE message was issued in the future.");
  }

  if (expirationTime.getTime() <= now.getTime()) {
    throw new SiweValidationError("SIWE message has expired.");
  }

  if (
    expirationTime.getTime() - issuedAt.getTime() > SIWE_NONCE_TTL_MS
  ) {
    throw new SiweValidationError("SIWE validity window is too long.");
  }

  const verified = await verifySignature({
    address: fields.address,
    message,
    signature,
  });

  if (!verified) {
    throw new SiweValidationError("Wallet signature is invalid.");
  }

  return fields;
}

export function addressesMatch(left: Address, right: Address) {
  return isAddressEqual(getAddress(left), getAddress(right));
}

function readField(line: string, label: string) {
  const prefix = `${label}: `;
  if (!line.startsWith(prefix)) {
    throw new SiweValidationError(`${label} field is missing.`);
  }

  return line.slice(prefix.length);
}

function validateDomain(domain: string) {
  if (
    domain.length < 1 ||
    domain.length > 255 ||
    /[\s/\\]/.test(domain)
  ) {
    throw new SiweValidationError("SIWE domain is invalid.");
  }
}

function validateUri(uri: string) {
  let parsed: URL;

  try {
    parsed = new URL(uri);
  } catch {
    throw new SiweValidationError("SIWE URI is invalid.");
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new SiweValidationError("SIWE URI protocol is invalid.");
  }
}

function validateStatement(statement: string) {
  if (!statement || statement.includes("\n")) {
    throw new SiweValidationError("SIWE statement is invalid.");
  }
}

function validateNonce(nonce: string) {
  if (!NONCE_PATTERN.test(nonce)) {
    throw new SiweValidationError("SIWE nonce is invalid.");
  }
}

function validateDate(value: string, label: string) {
  if (!Number.isFinite(Date.parse(value))) {
    throw new SiweValidationError(`${label} must be an ISO timestamp.`);
  }
}
