#!/usr/bin/env bash
set -euo pipefail

project=${1:?Usage: bash scripts/deploy-cloud-run.sh PROJECT_ID}
region=asia-northeast3
root=$(cd "$(dirname "$0")/.." && pwd)
bucket="orbis-pilot-${project}"
web=orbis-pilot
worker=orbis-pilot-worker
job=orbis-pilot-tick
operator_secret=orbis-operator-key
mail_secret=orbis-resend-api-key
mail_from=${ORBIS_MAIL_FROM:-}
mail_enabled=0
gc() { gcloud --quiet --project "$project" "$@"; }

if [[ $(gc billing projects describe "$project" --format='value(billingEnabled)' | tr '[:upper:]' '[:lower:]') != true ]]; then
  echo '이 프로젝트에 Google Cloud 결제 계정이 연결되어 있어야 합니다.' >&2
  exit 1
fi

gc services enable \
  iam.googleapis.com run.googleapis.com cloudbuild.googleapis.com \
  artifactregistry.googleapis.com secretmanager.googleapis.com \
  storage.googleapis.com cloudscheduler.googleapis.com

account() {
  local name=$1
  if ! gc iam service-accounts describe "$name@$project.iam.gserviceaccount.com" >/dev/null 2>&1; then
    gc iam service-accounts create "$name" --display-name="$name" >/dev/null
  fi
}
for name in orbis-web orbis-worker orbis-build orbis-scheduler; do account "$name"; done
web_sa="orbis-web@$project.iam.gserviceaccount.com"
worker_sa="orbis-worker@$project.iam.gserviceaccount.com"
builder_sa="orbis-build@$project.iam.gserviceaccount.com"
scheduler_sa="orbis-scheduler@$project.iam.gserviceaccount.com"
gc projects add-iam-policy-binding "$project" --member="serviceAccount:$builder_sa" \
  --role=roles/run.builder --condition=None >/dev/null

if ! gc storage buckets describe "gs://$bucket" >/dev/null 2>&1; then
  gc storage buckets create "gs://$bucket" --location="$region" \
    --uniform-bucket-level-access --public-access-prevention --soft-delete-duration=7d >/dev/null
fi
for member in "$web_sa" "$worker_sa"; do
  gc storage buckets add-iam-policy-binding "gs://$bucket" --member="serviceAccount:$member" \
    --role=roles/storage.objectUser >/dev/null
done

if ! gc secrets describe "$operator_secret" >/dev/null 2>&1; then
  openssl rand -hex 32 | tr -d '\n' | gc secrets create "$operator_secret" \
    --replication-policy=user-managed --locations="$region" --data-file=- >/dev/null
fi
gc secrets add-iam-policy-binding "$operator_secret" --member="serviceAccount:$web_sa" \
  --role=roles/secretmanager.secretAccessor >/dev/null
version() {
  gc secrets versions list "$1" --filter='state=ENABLED' --sort-by='~createTime' \
    --limit=1 --format='value(name.basename())'
}
operator_version=$(version "$operator_secret")
mail_args=(--clear-secrets)
if [[ -n "$mail_from" ]]; then
  [[ "$mail_from" != *'|'* ]] || exit 1
  mail_version=$(version "$mail_secret")
  [[ -n "$mail_version" ]] || exit 1
  gc secrets add-iam-policy-binding "$mail_secret" --member="serviceAccount:$worker_sa" \
    --role=roles/secretmanager.secretAccessor >/dev/null
  mail_enabled=1
  mail_args=(--set-secrets "ORBIS_RESEND_API_KEY=$mail_secret:$mail_version")
fi

settings="ORBIS_MODE=pilot|ORBIS_PILOT_BUCKET=$bucket|ORBIS_MAIL_ENABLED=$mail_enabled"
web_url=$(gc run services describe "$web" --region="$region" --format='value(status.url)' 2>/dev/null || true)
web_args=(--source="$root" --service-account="$web_sa")
if [[ -z "$web_url" ]]; then
  web_args+=(--no-allow-unauthenticated)
fi
gc run deploy "$web" --region="$region" "${web_args[@]}" \
  --build-service-account="projects/$project/serviceAccounts/$builder_sa" \
  --execution-environment=gen2 --cpu=1 --memory=512Mi --concurrency=12 --min=0 --max=2 --timeout=60s \
  --set-env-vars="^|^$settings|ORBIS_PILOT_ORIGIN=${web_url:-https://starting.invalid}" \
  --set-secrets="ORBIS_OPERATOR_KEY=$operator_secret:$operator_version"
web_url=$(gc run services describe "$web" --region="$region" --format='value(status.url)')
revision=$(gc run services describe "$web" --region="$region" --format='value(status.latestReadyRevisionName)')
image=$(gc run revisions describe "$revision" --region="$region" --format='value(status.imageDigest)')
[[ "$image" == *'@sha256:'* ]] || { echo '빌드한 컨테이너의 다이제스트를 확인할 수 없습니다.' >&2; exit 1; }
gc run services update "$web" --region="$region" --update-env-vars="ORBIS_PILOT_ORIGIN=$web_url"

gc run deploy "$worker" --image="$image" --region="$region" --service-account="$worker_sa" \
  --no-allow-unauthenticated --invoker-iam-check \
  --execution-environment=gen2 --cpu=1 --memory=512Mi --concurrency=1 --min=0 --max=1 --timeout=55s \
  --set-env-vars="^|^$settings|ORBIS_CLOUD_ROLE=worker|ORBIS_PILOT_ORIGIN=$web_url|ORBIS_MAIL_FROM=$mail_from" "${mail_args[@]}"
worker_url=$(gc run services describe "$worker" --region="$region" --format='value(status.url)')
gc run services add-iam-policy-binding "$worker" --region="$region" \
  --member="serviceAccount:$scheduler_sa" --role=roles/run.invoker >/dev/null

scheduler_action=create
if gc scheduler jobs describe "$job" --location="$region" >/dev/null 2>&1; then scheduler_action=update; fi
gc scheduler jobs "$scheduler_action" http "$job" --location="$region" \
  --schedule='* * * * *' --time-zone=Asia/Seoul --uri="$worker_url/tick" --http-method=POST \
  --oidc-service-account-email="$scheduler_sa" --oidc-token-audience="$worker_url" --attempt-deadline=50s
gc run services update "$web" --region="$region" --no-invoker-iam-check
curl --fail --silent --show-error "$web_url/health"
printf '\nORBIS %s\n' "$web_url"
