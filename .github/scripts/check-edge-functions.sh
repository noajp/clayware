#!/usr/bin/env bash
# Edge Functions の型の検査。PR の CI（ci.yml）と本番に出す前（deploy-functions.yml）
# の両方がこれを呼ぶので、検査の中身はここにだけ書く。
#
#   check-edge-functions.sh            index.ts を持つ関数をすべて（_shared を除く）
#   check-edge-functions.sh fn1 fn2    名前を挙げた関数だけ
#
# 通らない関数を最後に一覧で出し、一つでもあれば 1 で終わる。
set -euo pipefail

root="supabase/functions"

if [ "$#" -gt 0 ]; then
  names="$*"
else
  names=$(find "$root" -mindepth 2 -maxdepth 2 -name index.ts ! -path "$root/_shared/*" \
    | awk -F/ '{print $3}' | sort)
fi

# npm: の指定子を node_modules に解決させる。
config="$(mktemp -d)/deno.json"
echo '{"nodeModulesDir":"auto"}' > "$config"

failed=""
for fn in $names; do
  echo "::group::deno check $fn"
  if ! deno check --config "$config" "$root/$fn/index.ts"; then failed="$failed $fn"; fi
  echo "::endgroup::"
done

if [ -n "$failed" ]; then
  echo "::error::型の検査に通らない関数:$failed"
  {
    echo "### 型の検査に通らない Edge Functions"
    for fn in $failed; do echo "- \`$fn\`"; done
  } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
  exit 1
fi
echo "型の検査に通った関数: $(echo $names)"
