# Worker

Future asynchronous jobs for GitHub collection, contribution evaluation,
anti-gaming checks, report generation, and retryable external integrations.

`evaluation-job-runner.ts` processes one queued Gemini evaluation job using the
current Supabase schema.

`github-evidence-collector.ts` collects public GitHub commit, pull request,
review, changed-file, test, and documentation evidence for that job.

## Scheduling

현재 평가 worker endpoint는 Vercel Cron으로 등록하지 않았음.
Vercel Hobby 플랜에서는 Cron Jobs가 하루 1회만 실행 가능하므로, 평가 작업을 적시에 처리하기에 적합하지 않다고 판단함.

현재 MVP 단계에서는 `EVALUATION_WORKER_TOKEN`을 사용해
`POST /api/evaluation/jobs/process`를 수동 호출하여 평가 job을 처리 가능함.

추후 자동화는 아래 중 하나를 선택한 뒤 추가할 것:
- Vercel Pro Cron
- 외부 스케줄러
- 별도 worker 프로세스
