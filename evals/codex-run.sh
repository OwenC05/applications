#!/usr/bin/env bash
# One Codex eval run, following docs/plugin-packaging.md §3 ("Codex: install, isolated run,
# uninstall") step by step. Git Bash on Windows.
#
#   bash evals/codex-run.sh [case-id] [label]      default: 08-codex-bnp-why-us pass1
#
# Quota rule from the coordinator (2026-12-05): at most 2 Codex runs in total; on any usage
# or rate-limit message, stop and record the case as blocked. This script never retries.
set -o pipefail   # not -u: clean() (verbatim from §3) names PROGRAMDATA, unset in Git Bash (ProgramData)

CASE="${1:-08-codex-bnp-why-us}"
LABEL="${2:-pass1}"
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
clean() { env -i PATH="$PATH" HOME="$HOME" USERPROFILE="$USERPROFILE" APPDATA="$APPDATA" LOCALAPPDATA="$LOCALAPPDATA" SYSTEMROOT="$SYSTEMROOT" WINDIR="$WINDIR" TEMP="$TEMP" TMP="$TMP" COMSPEC="$COMSPEC" PATHEXT="$PATHEXT" USERNAME="$USERNAME" PROGRAMDATA="$PROGRAMDATA" PROGRAMFILES="$PROGRAMFILES" "$@"; }

STAMP="$(date -u +%Y-%m-%dT%H-%M-%S)"
RUN="${CASE}__plugin__codex__${STAMP}"
TMPROOT="$(cygpath -u "$TEMP")/copilot-evals"
T="$TMPROOT/runs/$RUN"
PLUGIN="$T/plugin"                        # a copy of the repo (plugin files)
WORK="$TMPROOT/work-codex"                # cwd for the run; not inside a repo
APPDATA_TMP_U="$T/appdata"                # the server's data folder becomes <this>\application-copilot
DATA="$APPDATA_TMP_U/application-copilot"
OUT="$HERE/results/$LABEL/$RUN"
mkdir -p "$PLUGIN" "$WORK" "$DATA" "$OUT"
PLUGIN_WIN="$(cygpath -w "$PLUGIN")"
APPDATA_TMP="$(cygpath -w "$APPDATA_TMP_U")"
CACHE_DIR="$HOME/.codex/plugins/cache/application-copilot"

# What §3's install touches, so cleanup removes only what this run created (review L17).
. "$HERE/lib/codex-cleanup.sh"
codex_config_guard || exit 1
agent_plugins_snapshot
echo "before: plugins/data exists=$BEFORE_DATA_EXISTS, agent-plugins:$BEFORE_AGENT_PLUGINS"

node "$HERE/codex-helper.mjs" prepare "$CASE" "$PLUGIN" "$DATA" "$OUT" "$T/prompt.txt" "$LABEL" "$RUN" || exit 1

uninstall() {
  echo "--- uninstall"
  clean codex plugin remove application-copilot@application-copilot --json
  clean codex plugin marketplace remove application-copilot --json
  echo "config.toml mentions after uninstall: $(grep -c application-copilot "$HOME/.codex/config.toml" || true) (expect 0)"
  # The empty cache folder and the one agent-plugins/<id> folder recorded below; nothing else.
  codex_cleanup
}
trap uninstall EXIT

# 1. install
echo "--- install"
clean codex plugin marketplace add "$PLUGIN" --json || exit 1
clean codex plugin add application-copilot@application-copilot --json || exit 1
record_agent_plugin "after install"

# 2. run, isolated (the §3 command; prompt from the case)
echo "--- run $RUN"
cd "$WORK" && clean APPDATA="$APPDATA_TMP" codex exec --json --ephemeral --ignore-user-config --ignore-rules \
  --skip-git-repo-check -s read-only --disable hooks --disable memories --disable apps \
  -c 'windows.sandbox="elevated"' -c 'approval_policy="never"' -c 'model_reasoning_effort="low"' \
  -c "marketplaces={\"application-copilot\"={source_type=\"local\",source='$PLUGIN_WIN'}}" \
  -c 'plugins={"application-copilot@application-copilot"={enabled=true}}' \
  -C "$WORK" "$(cat "$T/prompt.txt")" < /dev/null > "$T/events.jsonl" 2> "$T/stderr.txt"
echo "codex exit $?"
record_agent_plugin "after the run"
cd "$REPO"

if grep -i -E "usage limit|rate limit|quota" "$T/events.jsonl" "$T/stderr.txt" >/dev/null; then
  echo "!!! Codex reported a usage or rate limit. Stop the Codex runs (coordinator rule)."
  grep -i -h -E "usage limit|rate limit|quota" "$T/events.jsonl" "$T/stderr.txt" | head -3
fi

# 3. stray app/server processes from the plugin copy or the install cache
STRAY="$(node "$HERE/codex-helper.mjs" kill "$PLUGIN_WIN" "$(cygpath -w "$CACHE_DIR")")"
echo "stray processes killed: $STRAY"

node "$HERE/codex-helper.mjs" finish "$OUT" "$T/events.jsonl" "$DATA" "$STRAY"
cp "$T/stderr.txt" "$OUT/stderr.txt" 2>/dev/null || true
