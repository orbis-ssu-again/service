# Dispute insight worker

This worker is a human-review aid for open disputes. It is deliberately
separate from the public GitHub evaluation worker.

## Safety boundary

1. A GIDAN administrator prepares text in `dispute_ai_redactions`.
2. The text must already have direct identifiers and unnecessary sensitive
   material removed.
3. Queue creation freezes the selected redaction IDs and SHA-256 hashes.
4. The worker loads only those exact rows. It never reads `disputes.statement`,
   `dispute_evidence.source_url`, or private Storage objects.
5. Model output must match the strict non-binding schema and may cite only the
   frozen redaction IDs.
6. The result is review material only. Resolution still requires a human
   decision and the configured GIDAN Safe.

## Required server environment

```dotenv
GEMINI_DISPUTE_PROCESSING_APPROVED=true
GEMINI_DISPUTE_PROCESSING_TIER=paid_enterprise
GEMINI_DISPUTE_MODEL=
GEMINI_DISPUTE_API_KEY=
GEMINI_DISPUTE_ENDPOINT_BASE_URL=
DISPUTE_INSIGHT_WORKER_TOKEN=
```

The API key, endpoint, model, and account tier must belong to the separately
approved sensitive-data processing environment. These values must never be
exposed to browser code or committed.

Process one queued job with:

```text
POST /api/admin/dispute-insights/process
Authorization: Bearer <DISPUTE_INSIGHT_WORKER_TOKEN>
```

An external scheduler or dedicated worker may call the endpoint. Do not use a
public, unauthenticated cron URL.
