import assert from "node:assert/strict";
import test from "node:test";

import {
  canonicalJsonStringify,
  canonicalizeAgreement,
  canonicalizeListing,
  type CanonicalListingInput,
} from "../packages/domain/canonical-agreement";

const SPONSOR = "0x1111111111111111111111111111111111111111";
const DEVELOPER = "0x2222222222222222222222222222222222222222";
const LISTING_NONCE = "018f47a2-12ab-4ac7-8f6d-7cd11db91e34";
const AGREEMENT_NONCE = "d826c97a-0f10-42c9-a229-b3eb7f83ff75";
const SOURCE_RECORD_ID = "792db6b4-d47e-4b86-83ac-c4d47b3b43ff";

function createListingFixture(): CanonicalListingInput {
  return {
    giwaFeatureRequirements: ["Safe", "Dojang", "Safe"],
    initialDeveloper: DEVELOPER,
    licenseSpdxId: "Apache-2.0",
    milestones: [
      {
        acceptanceCriteriaHash:
          "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        amountWei: 1_000_000_000_000_000n,
        dueAt: 1_800_000_000,
        gracePeriodSeconds: 86_400,
        reviewPeriodSeconds: 172_800,
      },
      {
        acceptanceCriteriaHash:
          "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        amountWei: "2000000000000000",
        dueAt: "1800604800",
        gracePeriodSeconds: "86400",
        reviewPeriodSeconds: "172800",
      },
    ],
    nonce: LISTING_NONCE,
    repositoryUrl: "https://github.com/gidan-labs/example.git",
    selectionDeadline: 1_790_000_000,
    sourceType: "direct_offer" as const,
    sponsor: SPONSOR,
    summary: "GIWA 생태계에 재사용 가능한 기능을 구현합니다.",
    title: "GIWA 오픈소스 기능 구현",
  };
}

test("produces one golden canonical listing JSON and hash", () => {
  const document = canonicalizeListing(createListingFixture());

  assert.equal(
    document.canonicalJson,
    '{"attachments":[],"giwaFeatureRequirements":["Dojang","Safe"],"initialDeveloper":"0x2222222222222222222222222222222222222222","licenseSpdxId":"Apache-2.0","milestones":[{"acceptanceCriteriaHash":"0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","amountWei":"1000000000000000","dueAt":"1800000000","gracePeriodSeconds":"86400","index":"0","reviewPeriodSeconds":"172800"},{"acceptanceCriteriaHash":"0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","amountWei":"2000000000000000","dueAt":"1800604800","gracePeriodSeconds":"86400","index":"1","reviewPeriodSeconds":"172800"}],"nonce":"018f47a2-12ab-4ac7-8f6d-7cd11db91e34","repositoryUrl":"https://github.com/gidan-labs/example","schema":"gidan.listing.v2","selectionDeadline":"1790000000","sourceType":"direct_offer","sponsor":"0x1111111111111111111111111111111111111111","summary":"GIWA 생태계에 재사용 가능한 기능을 구현합니다.","title":"GIWA 오픈소스 기능 구현"}',
  );
  assert.equal(
    document.hash,
    "0x80bed381f6c0dad706bfaa37eeb2499dba8a8e5dc7e8c1b35a9ad26828e80ed1",
  );
});

test("produces one golden agreement hash bound to the listing and parties", () => {
  const listing = canonicalizeListing(createListingFixture());
  const agreement = canonicalizeAgreement({
    developer: DEVELOPER,
    listingTermsHash: listing.hash,
    nonce: AGREEMENT_NONCE,
    selectedApplicationId: null,
    sourceRecordId: SOURCE_RECORD_ID,
    sourceType: "direct_offer",
    sponsor: SPONSOR,
    termsRevision: 1,
  });

  assert.equal(
    agreement.hash,
    "0x50b5efb1e5f909f51723a67fceff6ea06e57a77ee6b4fb60fff995873825c46a",
  );
  assert.equal(agreement.value.listingTermsHash, listing.hash);
});

test("binds normalized attachment metadata into the listing terms hash", () => {
  const first = canonicalizeListing({
    ...createListingFixture(),
    attachments: [
      {
        contentSha256:
          "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
        contentType: "application/pdf",
        fileName: "요구사항.pdf",
        fileSize: 1024,
      },
    ],
  });
  const changed = canonicalizeListing({
    ...createListingFixture(),
    attachments: [
      {
        contentSha256:
          "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
        contentType: "application/pdf",
        fileName: "요구사항.pdf",
        fileSize: 1024,
      },
    ],
  });

  assert.notEqual(first.hash, changed.hash);
  assert.equal(first.value.attachments[0]?.fileName, "요구사항.pdf");
  assert.throws(
    () =>
      canonicalizeListing({
        ...createListingFixture(),
        attachments: [
          {
            contentSha256: "not-a-sha256",
            contentType: "application/pdf",
            fileName: "요구사항.pdf",
            fileSize: 1024,
          },
        ],
      }),
    /SHA-256/,
  );
});

test("rejects missing nonces, ambiguous integers, and invalid assignments", () => {
  assert.throws(
    () =>
      canonicalizeListing({
        ...createListingFixture(),
        nonce: "",
      }),
    /UUID v4/,
  );
  assert.throws(
    () =>
      canonicalizeListing({
        ...createListingFixture(),
        milestones: [
          {
            ...createListingFixture().milestones[0],
            amountWei: "01",
          },
        ],
      }),
    /canonical unsigned integer/,
  );
  assert.throws(
    () =>
      canonicalizeListing({
        ...createListingFixture(),
        initialDeveloper: null,
      }),
    /direct offer/,
  );
  assert.throws(
    () =>
      canonicalizeAgreement({
        developer: DEVELOPER,
        listingTermsHash:
          "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        nonce: AGREEMENT_NONCE,
        selectedApplicationId: null,
        sourceRecordId: SOURCE_RECORD_ID,
        sourceType: "open_rfp",
        sponsor: SPONSOR,
        termsRevision: 1,
      }),
    /application/,
  );
});

test("canonical JSON sorts object keys and rejects unsupported values", () => {
  assert.equal(
    canonicalJsonStringify({ z: 1, a: { d: true, c: null } }),
    '{"a":{"c":null,"d":true},"z":1}',
  );
  assert.throws(
    () => canonicalJsonStringify({ invalid: undefined }),
    /undefined/,
  );
  assert.throws(
    () => canonicalJsonStringify({ invalid: Number.NaN }),
    /finite safe integers/,
  );
});

// --- Column-privilege discipline ------------------------------------------
//
// `authenticated` holds column-level SELECT on sponsors and developer_listings,
// and sponsors.user_id and developer_listings.developer_id were never granted.
// PostgreSQL checks column privileges on WHERE too, so filtering on either
// through the anon-key client fails with "permission denied for table ...".
// Every call site that got this wrong also discarded the error, so the failure
// was indistinguishable from "this user has no row" -- a verified sponsor was
// sent back to the registration screen, and the applicant list 404'd.
//
// Four pages had it independently, which is why this is a test rather than a
// note. packages/auth/sponsor.ts is the sanctioned way to resolve a sponsor.

const UNGRANTED_FILTERS = [
  { table: "sponsors", column: "user_id" },
  { table: "developer_listings", column: "developer_id" },
];

async function appSourceFiles(directory: string): Promise<string[]> {
  const { readdir } = await import("node:fs/promises");
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      files.push(...(await appSourceFiles(full)));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      files.push(full);
    }
  }
  return files;
}

test("no page filters an ungranted column through the anon-key client", async () => {
  const { readFile } = await import("node:fs/promises");
  const offenders: string[] = [];

  for (const file of await appSourceFiles("app")) {
    const source = await readFile(file, "utf8");
    if (!source.includes("createSupabaseServerClient")) continue;

    // The identifier a service-role client is bound to in this file. Anything
    // else reaching .from() is the cookie-scoped anon-key client.
    const adminNames = new Set(
      [...source.matchAll(/const\s+(\w+)\s*=\s*(?:await\s+)?createSupabaseAdminClient\(/g)].map(
        (match) => match[1],
      ),
    );

    for (const { table, column } of UNGRANTED_FILTERS) {
      const pattern = new RegExp(
        String.raw`(\w+)\s*\.from\("${table}"\)([\s\S]{0,400}?)(?=\.maybeSingle\(|\.single\(|;)`,
        "g",
      );
      for (const match of source.matchAll(pattern)) {
        const [, client, body] = match;
        if (adminNames.has(client)) continue;
        if (!body.includes(`.eq("${column}"`)) continue;
        const line = source.slice(0, match.index).split("\n").length;
        offenders.push(`${file}:${line} filters ${table}.${column}`);
      }
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `Use packages/auth/sponsor.ts or the service-role client:\n${offenders.join("\n")}`,
  );
});
