#!/usr/bin/env bash
# Pictures (community infographics, copies of pictures from other sites, photos sent to the Telegram bot) are kept in a Cloudflare R2 bucket,
# not in git. `restore` copies them into the working folder so the scripts see what they always saw; `save` uploads whatever is new.
# Uses R2's S3 interface: the access key is the Account API token's id and the secret is the SHA-256 of the token value (Cloudflare's scheme),
# so one Account API token is all that is needed. With no token set (a fork, a local run) it does nothing and succeeds.
# The GitHub secret names are spelled CLOUDFARE_* (typo kept on purpose); the workflows map them to CLOUDFLARE_*.
set -euo pipefail
mode="${1:-}"; BUCKET="${R2_BUCKET:-go-field-notes-images}"
scope="${2:-}"
if [[ "$mode" == private-* ]]; then
  case "$scope" in
    discord) old_file=infographics.json ;;
    registry) old_file=data/g47ix-infographics-review.json ;;
    held) [ "$mode" = "private-save" ] || { echo "Unknown private review operation"; exit 1; } ;;
    *) echo "Unknown private review state scope"; exit 1 ;;
  esac
  private_dir="${RUNNER_TEMP:?Private review storage requires RUNNER_TEMP}/gofn-review"
  private_file="$private_dir/$scope.json"
fi
if [ -z "${CLOUDFLARE_API_TOKEN:-}" ] || [ -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]; then
  if [[ "$mode" == private-* ]]; then echo "Private review storage requires the configured R2 identity"; exit 1; fi
  echo "R2 sync skipped: no Cloudflare token in this run."; exit 0
fi
# The token check is a Cloudflare API call that now and then answers 5xx. Try a few times; if it still fails, a restore carries on
# (the validator fails loudly if a picture is then missing) but a SAVE must fail: skipping it with exit 0 let the workflow commit data
# that points at pictures which never reached R2 (the lost "GO Weekly T16" picture, 2026-11-16).
id=""; v=""
for attempt in 1 2 3; do
  v=$(curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/tokens/verify" || true)
  id=$(printf %s "$v" | python3 -c "import sys,json;print(json.load(sys.stdin)['result']['id'])" 2>/dev/null) && [ -n "$id" ] && break
  id=""; [ "$attempt" -lt 3 ] && sleep "${R2_VERIFY_RETRY_DELAY:-5}"
done
if [ -z "$id" ]; then
  if [[ "$mode" == private-* ]]; then echo "Private review storage could not verify its R2 identity"; exit 1; fi
  echo "::warning title=R2::token check failed: $(printf %s "$v" | tr -d '\n' | cut -c1-200)"
  if [ "$mode" = "save" ]; then echo "::error title=R2::token check failed after 3 tries, pictures NOT saved"; exit 1; fi
  exit 0
fi
export AWS_ACCESS_KEY_ID="$id" AWS_SECRET_ACCESS_KEY="$(printf %s "$CLOUDFLARE_API_TOKEN" | sha256sum | cut -d' ' -f1)" AWS_DEFAULT_REGION=auto
EP="https://$CLOUDFLARE_ACCOUNT_ID.r2.cloudflarestorage.com"
if [[ "$mode" == private-* ]]; then
  umask 077
  mkdir -p "$private_dir"
  key="private/infographic-review/$scope.json"
  # Pictures that may not be published, plus their list. The Worker serves them to the owner only.
  if [ "$scope" = "held" ]; then
    python3 -c 'import json,sys
assert isinstance(json.load(open(sys.argv[1]))["items"],list)' "$private_dir/held/queue.json"
    aws s3 sync "$private_dir/held" "s3://$BUCKET/private/infographic-review/held" --endpoint-url "$EP" --only-show-errors
    echo "Private review state $mode complete ($scope)"
    exit 0
  fi
  validate_private_state() {
    python3 -c 'import json,sys
value=json.load(open(sys.argv[1]))
assert isinstance(value,dict)
assert isinstance(value.get("candidates"), list) if sys.argv[2]=="registry" else bool(value.get("message_id"))' "$private_file" "$scope"
  }
  case "$mode" in
    private-restore)
      failure="$private_dir/$scope-error.log"
      if aws s3api head-object --bucket "$BUCKET" --key "$key" --endpoint-url "$EP" >/dev/null 2>"$failure"; then
        aws s3 cp "s3://$BUCKET/$key" "$private_file" --endpoint-url "$EP" --only-show-errors
      elif grep -q '(404)' "$failure"; then
        # One-time input from the last reviewed main snapshot. Unavailable
        # credentials/network never qualify as a missing private object.
        seed=7a869b60a0198b8ec119598744214b216779b3ae
        git cat-file -e "$seed:$old_file" 2>/dev/null || git fetch --quiet --depth=1 origin "$seed"
        git show "$seed:$old_file" > "$private_file"
      else
        echo "Could not read the private review state from R2"
        exit 1
      fi
      validate_private_state
      ;;
    private-save)
      # Never replace existing state with a malformed or empty workflow output.
      validate_private_state
      aws s3 cp "$private_file" "s3://$BUCKET/$key" --endpoint-url "$EP" --content-type application/json --only-show-errors
      ;;
    *) echo "Unknown private review operation"; exit 1 ;;
  esac
  echo "Private review state $mode complete ($scope)"
  exit 0
fi
# key prefix -> folder
PAIRS="infographics:public/infographics img/ext:public/img/ext tg-inbox:data/tg-inbox archive:data/archive"
for pair in $PAIRS; do
  prefix="${pair%%:*}"; dir="${pair##*:}"
  # R2_ONLY=infographics restores or saves just that one folder (a quick run that only needs the pictures)
  if [ -n "${R2_ONLY:-}" ] && [ "$prefix" != "$R2_ONLY" ]; then continue; fi
  case "$mode" in
    restore) mkdir -p "$dir"; aws s3 sync "s3://$BUCKET/$prefix" "$dir" --endpoint-url "$EP" --only-show-errors || echo "::warning title=R2::restore of $prefix failed" ;;
    save)    [ -d "$dir" ] && { aws s3 sync "$dir" "s3://$BUCKET/$prefix" --endpoint-url "$EP" --only-show-errors || { echo "::error title=R2::saving $prefix failed"; exit 1; }; } ;;
    *) echo "usage: r2-sync.sh restore|save"; exit 2 ;;
  esac
done
echo "R2 $mode done."
