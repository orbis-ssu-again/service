# Domain

Shared business rules and types for quests, offers, milestones, evidence,
approvals, disputes, and payments. This package must not depend on web or
infrastructure frameworks.

`canonical-agreement.ts` is the authoritative V1 encoding for
`listingTermsHash` and `agreementTermsHash`. It:

- requires application-issued lowercase UUID v4 nonces;
- normalizes wallet addresses and public GitHub repository URLs;
- represents every unsigned integer as an unambiguous decimal string;
- binds source type, sponsor, developer assignment, license, GIWA
  requirements, milestone amounts, deadlines, and criteria hashes;
- sorts object keys and set-like GIWA feature requirements; and
- hashes the resulting UTF-8 JSON with `keccak256`.

Frontend previews, trusted server routes, database persistence, and contract
fixtures must call this module rather than constructing hashes independently.
