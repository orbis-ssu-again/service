# Evaluation

Explainable contribution-quality evaluation for GIDAN. Raw GitHub activity
counts are inputs, not the final developer score.

## Files

- `quantitative-score.ts`: first quantitative baseline for GitHub activity.
- `qualitative-evaluation.ts`: Gemini qualitative result types, rubric,
  structured-output schema, runtime guard, and database mapping helper.
- `gemini-qualitative-evaluator.ts`: Gemini `generateContent` adapter. The
  server-side caller provides `GEMINI_API_KEY`; this package must not expose it
  to browser code.
- `gemini-qualitative-service.ts`: server-side Gemini call helper.
- `dispute-insight.ts`: strictly non-binding dispute result schema and
  redacted-evidence citation guard.
- `gemini-dispute-insight.ts`: paid-processing-only Gemini adapter. It receives
  only administrator-prepared records from `dispute_ai_redactions`; original
  dispute statements, URLs, and Storage objects are outside its input type.
- `anti-gaming.ts`: lightweight contribution-risk signals for review.
- GitHub evidence is collected by `services/evaluation-worker` before these
  package helpers calculate and normalize the evaluation result.

## Current Scope

- Gemini qualitative evaluation is a review aid, not the final approval
  authority.
- Final composition weights between quantitative and qualitative evaluation are
  intentionally not fixed yet. Decide them later from evaluation results,
  sponsor approval outcomes, and review feedback.
- Existing database columns are mapped directly; extra Gemini fields are kept in
  `raw_response` until the team decides whether they need first-class columns.
- Private offer notes, source code, and raw provider responses must stay in
  server-controlled storage with strict access rules.
- Sensitive dispute insights additionally require
  `GEMINI_DISPUTE_PROCESSING_APPROVED=true`,
  `GEMINI_DISPUTE_PROCESSING_TIER=paid_enterprise`, a separate
  `GEMINI_DISPUTE_API_KEY`, and `DISPUTE_INSIGHT_WORKER_TOKEN`. Queue creation
  freezes the redaction IDs and hashes in a manifest. The worker cannot load
  original evidence and its result cannot execute a verdict or payment.

## Research Basis

Evaluation dimensions are based on software quality and contribution-value
research, not on fixed numeric weights.

- ISO/IEC 25010 product quality model:
  https://www.iso.org/standard/78176.html
- QualCode maintainability framework based on ISO/IEC 25010:
  https://www.sciencedirect.com/science/article/pii/S0167642325001388
- Modern code review and long-term software quality:
  https://doi.org/10.1007/s10664-015-9381-9
- Development value of code contributions:
  https://digicoll.lib.berkeley.edu/record/133660
