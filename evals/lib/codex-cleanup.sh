# Codex side effects of one eval run (review L17). Sourced by evals/codex-run.sh; tested
# with a fake HOME in test/evals-cleanup.test.mjs. Bash (Git Bash on Windows).
#
# The install (at the latest, the run) creates one ~/.codex/plugins/data/agent-plugins/<id>
# folder. codex-run.sh notes the folders that existed before, records the single new one as
# soon as it appears, and removes only that one. If more than one new folder appears at once,
# another Codex session was busy: nothing is removed and the names are printed.

CODEX_PLUGINS="$HOME/.codex/plugins"
AGENT_PLUGINS_DIR="$CODEX_PLUGINS/data/agent-plugins"
OUR_AGENT_PLUGIN=""
AGENT_PLUGINS_UNCLEAR=""

# Refuse to run unless ~/.codex/config.toml exists and doesn't mention application-copilot.
# A missing or unreadable file also refuses (the safe default), with its own message.
codex_config_guard() {
  local cfg="$HOME/.codex/config.toml" hits rc
  if [ ! -f "$cfg" ]; then
    echo "~/.codex/config.toml not found; refusing to run. Start Codex once and sign in (docs/plugin-packaging.md §3), then try again."
    return 1
  fi
  hits="$(grep -c application-copilot "$cfg")"; rc=$?
  if [ "$rc" -gt 1 ]; then echo "could not read ~/.codex/config.toml; refusing to run"; return 1; fi
  if [ "$hits" != "0" ]; then
    echo "~/.codex/config.toml already mentions application-copilot ($hits lines); refusing to run. Remove it with codex plugin remove and codex plugin marketplace remove first."
    return 1
  fi
}

agent_plugins_snapshot() {
  BEFORE_DATA_EXISTS=0; [ -d "$CODEX_PLUGINS/data" ] && BEFORE_DATA_EXISTS=1
  BEFORE_AGENT_DIR_EXISTS=0; [ -d "$AGENT_PLUGINS_DIR" ] && BEFORE_AGENT_DIR_EXISTS=1
  BEFORE_AGENT_PLUGINS=" $(ls -1 "$AGENT_PLUGINS_DIR" 2>/dev/null | tr '\n' ' ')"
}

new_agent_plugins() {
  ls -1 "$AGENT_PLUGINS_DIR" 2>/dev/null | while IFS= read -r d; do
    case "$BEFORE_AGENT_PLUGINS " in *" $d "*) ;; *) printf '%s\n' "$d" ;; esac
  done
}

# $1: when (after install, after the run, at cleanup). Records once, then does nothing.
record_agent_plugin() {
  if [ -n "$OUR_AGENT_PLUGIN" ] || [ -n "$AGENT_PLUGINS_UNCLEAR" ]; then return 0; fi
  local new n
  new="$(new_agent_plugins)"
  n="$(printf '%s\n' "$new" | grep -c .)"
  if [ "$n" = "1" ]; then
    OUR_AGENT_PLUGIN="$new"; echo "agent-plugins/$new was created by this run ($1)"
  elif [ "$n" -gt 1 ]; then
    AGENT_PLUGINS_UNCLEAR="$(printf '%s ' $new)"
    echo "$n new agent-plugins folders ($1): $AGENT_PLUGINS_UNCLEAR; another Codex session? None will be removed."
  fi
}

codex_cleanup() {
  record_agent_plugin "at cleanup"
  local cache="$CODEX_PLUGINS/cache/application-copilot"
  if [ -d "$cache" ] && [ -z "$(find "$cache" -type f | head -1)" ]; then rm -rf "$cache" && echo "removed empty ~/.codex/plugins/cache/application-copilot"
  elif [ -d "$cache" ]; then echo "KEPT ~/.codex/plugins/cache/application-copilot (has files)"; fi
  if [ -n "$OUR_AGENT_PLUGIN" ] && [ -d "$AGENT_PLUGINS_DIR/$OUR_AGENT_PLUGIN" ]; then
    rm -rf "${AGENT_PLUGINS_DIR:?}/${OUR_AGENT_PLUGIN:?}" && echo "removed agent-plugins/$OUR_AGENT_PLUGIN"
  fi
  if [ -n "$AGENT_PLUGINS_UNCLEAR" ]; then echo "KEPT agent-plugins: $AGENT_PLUGINS_UNCLEAR(couldn't tell which one this run created)"; fi
  # Parent folders this run created, only if now empty: rmdir never removes contents.
  if [ "$BEFORE_AGENT_DIR_EXISTS" = "0" ] && rmdir "$AGENT_PLUGINS_DIR" 2>/dev/null; then echo "removed empty ~/.codex/plugins/data/agent-plugins"; fi
  if [ "$BEFORE_DATA_EXISTS" = "0" ] && rmdir "$CODEX_PLUGINS/data" 2>/dev/null; then echo "removed empty ~/.codex/plugins/data"; fi
}
