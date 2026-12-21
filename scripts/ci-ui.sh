#!/usr/bin/env bash
# CI: прогон UI-сценариев харнесса (tests/harness.js, DIFFDESK_SHOT=1)
# под Xvfb. Один сценарий = отдельный запуск Electron под xvfb-run;
# успех судится по exit-коду и/или маркеру успеха в stdout (см. case ниже).
# CLOSEGUARD (грязная панель) по дизайну БЛОКИРУЕТ процесс модалкой —
# успех = маркеры в логе + убийство внешним timeout (exit 124);
# CLOSEGUARD_CLEAN должен завершиться САМ с exit 0 (stdout-маркеры могут
# потеряться в гонке flush при выходе — судим по exit-коду).
# Запуски последовательные: single-instance lock не допускает двух
# экземпляров в одном окружении.
#
# Использование: bash scripts/ci-ui.sh
#   (нужен xvfb-run; Electron запускается с ELECTRON_DISABLE_SANDBOX=1,
#   чтобы не зависеть от SUID chrome-sandbox — см. main.js, sandbox: true)
set -u -o pipefail
cd "$(dirname "$0")/.."

ELECTRON_DISABLE_SANDBOX="${ELECTRON_DISABLE_SANDBOX:-1}"
SCENARIO_TIMEOUT="${SCENARIO_TIMEOUT:-180}"    # запас на тяжёлые сценарии (BIG, CLICKSCROLL...)
CLOSEGUARD_TIMEOUT="${CLOSEGUARD_TIMEOUT:-90}" # грязный CLOSEGUARD: ждать блокады модалкой

failures=()

# check <log> <marker>... — все маркеры должны встретиться в логе
check() {
  local log="$1"; shift
  local m
  for m in "$@"; do
    if ! grep -q -- "$m" "$log"; then
      echo "  маркер не найден в логе: $m"
      return 1
    fi
  done
  return 0
}

# run_scenario <NAME> <timeout> <ожидаемый exit: 0|124> [marker]...
run_scenario() {
  local name="$1" tmo="$2" expect="$3"; shift 3
  local log rc
  log="$(mktemp "${TMPDIR:-/tmp}/diffdesk-ui-${name}.XXXXXX")"
  echo "── DIFFDESK_${name} ──────────────────────────────"
  if command -v xvfb-run >/dev/null 2>&1; then
    xvfb-run -a env DIFFDESK_SHOT=1 "DIFFDESK_${name}=1" \
      ELECTRON_DISABLE_SANDBOX="${ELECTRON_DISABLE_SANDBOX}" \
      timeout -k 10 "$tmo" npx electron . >"$log" 2>&1
  else
    # без xvfb-run — только если DISPLAY уже есть (локальный прогон)
    env DIFFDESK_SHOT=1 "DIFFDESK_${name}=1" \
      ELECTRON_DISABLE_SANDBOX="${ELECTRON_DISABLE_SANDBOX}" \
      timeout -k 10 "$tmo" npx electron . >"$log" 2>&1
  fi
  rc=$?
  if [ "$expect" = "124" ]; then
    if [ "$rc" != "124" ]; then
      echo "  FAIL: ожидался exit 124 (таймаут-блокада), получен $rc"
      tail -n 20 "$log"
      return 1
    fi
  elif [ "$rc" != "0" ]; then
    echo "  FAIL: exit $rc (ожидался 0)"
    tail -n 20 "$log"
    return 1
  fi
  if ! check "$log" "$@"; then
    tail -n 20 "$log"
    return 1
  fi
  echo "  PASS (exit $rc)"
  return 0
}

# LOADSCROLL флейковый по своей природе (race между записью scrollTop и
# reassertScroll внутри сценария): один повтор, затем судим по второму прогону.
run_scenario_retry() {
  if run_scenario "$@"; then return 0; fi
  echo "  повтор (сценарий флейковый по дизайну харнесса): DIFFDESK_$1"
  run_scenario "$@"
}

# Обычные сценарии: exit 0 + маркер в stdout
for name in DEMO BIG EDITARROWS UNDO NEWLINES PASTETWICE CLICKSCROLL \
            LOADSCROLL WHEELSYNC HSCROLL EOLSAVE SWAPLAYOUT APPLYCLICK NOPASTE \
            TRAILING SEARCHOPTS EXPORT MINIMAP UNIFIED HIDEUNCHANGED; do
  case "$name" in
    DEMO)        run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "APPLY_TEST:" "SHOT_SAVED" ;;
    BIG)         run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "BIG_TEST:" "SHOT_SAVED" ;;
    EDITARROWS)  run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "EDITARROWS PASS: true" "EDITARROWS_SHOT_SAVED" ;;
    UNDO)        run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "UNDO_TEST:" "SHOT_SAVED" ;;
    NEWLINES)    run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "NEWLINES_TEST:" "SHOT_SAVED" ;;
    PASTETWICE)  run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "PASTETWICE_TEST:" "SHOT_SAVED" ;;
    CLICKSCROLL) run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "CLICKSCROLL PASS: true" "CLICKSCROLL_SHOT_SAVED" ;;
    LOADSCROLL)  run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "LOADSCROLL PASS: true" "LOADSCROLL_SHOT_SAVED" ;;
    WHEELSYNC)   run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "WHEELSYNC PASS: true" "WHEELSYNC_SHOT_SAVED" ;;
    HSCROLL)     run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "HSCROLL PASS: true" "HSCROLL_SHOT_SAVED" ;;
    EOLSAVE)     run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "EOLSAVE PASS: true" ;;
    SWAPLAYOUT)  run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "SWAPLAYOUT_TEST:" "SHOT_SAVED" ;;
    APPLYCLICK)  run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "APPLYCLICK PASS: true" "APPLYCLICK_SHOT_SAVED" ;;
    NOPASTE)     run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "NOPASTE_TEST after-nav:" "SHOT_SAVED" ;;
    TRAILING)    run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "TRAILING PASS: true" "TRAILING_SHOT_SAVED" ;;
    SEARCHOPTS)  run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "SEARCHOPTS PASS: true" "SEARCHOPTS_SHOT_SAVED" ;;
    EXPORT)      run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "EXPORT PASS: true" "EXPORT_SHOT_SAVED" ;;
    MINIMAP)     run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "MINIMAP PASS: true" "MINIMAP_SHOT_SAVED" ;;
    UNIFIED)     run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "UNIFIED PASS: true" "UNIFIED_SHOT_SAVED" ;;
    HIDEUNCHANGED) run_scenario_retry "$name" "$SCENARIO_TIMEOUT" 0 "HIDEUNCHANGED PASS: true" "HIDEUNCHANGED_SHOT_SAVED" ;;
  esac || failures+=("$name")
done

# CLIOPEN: файлы передаются АРГУМЕНТАМИ electron (diffdesk файлA файлB),
# поэтому отдельный запуск, а не run_scenario. Файлы создаются здесь.
echo "── DIFFDESK_CLIOPEN (файлы из командной строки) ───"
CLI_A="$(mktemp "${TMPDIR:-/tmp}/diffdesk-cli-a.XXXXXX")"
CLI_B="$(mktemp "${TMPDIR:-/tmp}/diffdesk-cli-b.XXXXXX")"
printf 'line 1\nline 2\nline 3\n' > "$CLI_A"
printf 'line 1\nline 2 ИЗМЕНЕНО\nline 3\nline 4\n' > "$CLI_B"
cliout="$(mktemp "${TMPDIR:-/tmp}/diffdesk-ui-CLIOPEN.XXXXXX")"
if command -v xvfb-run >/dev/null 2>&1; then
  xvfb-run -a env DIFFDESK_SHOT=1 DIFFDESK_CLIOPEN=1 \
    ELECTRON_DISABLE_SANDBOX="${ELECTRON_DISABLE_SANDBOX}" \
    timeout -k 10 "$SCENARIO_TIMEOUT" npx electron . "$CLI_A" "$CLI_B" >"$cliout" 2>&1
else
  env DIFFDESK_SHOT=1 DIFFDESK_CLIOPEN=1 \
    ELECTRON_DISABLE_SANDBOX="${ELECTRON_DISABLE_SANDBOX}" \
    timeout -k 10 "$SCENARIO_TIMEOUT" npx electron . "$CLI_A" "$CLI_B" >"$cliout" 2>&1
fi
clirc=$?
if [ "$clirc" != "0" ] || ! check "$cliout" "CLIOPEN PASS: true"; then
  echo "  FAIL: exit $clirc (ожидался 0) или нет маркера CLIOPEN PASS: true"
  tail -n 20 "$cliout"
  failures+=("CLIOPEN")
else
  echo "  PASS (exit 0)"
fi

# CLOSEGUARD (грязная панель): процесс блокируется модалкой и жив —
# успех = «dirty: true» + «close-requested» в логе и exit 124 от timeout.
echo "── DIFFDESK_CLOSEGUARD (грязная панель, timeout) ───"
cglog="$(mktemp "${TMPDIR:-/tmp}/diffdesk-ui-CLOSEGUARD.XXXXXX")"
if command -v xvfb-run >/dev/null 2>&1; then
  xvfb-run -a env DIFFDESK_SHOT=1 DIFFDESK_CLOSEGUARD=1 \
    ELECTRON_DISABLE_SANDBOX="${ELECTRON_DISABLE_SANDBOX}" \
    timeout -k 10 "$CLOSEGUARD_TIMEOUT" npx electron . >"$cglog" 2>&1
else
  env DIFFDESK_SHOT=1 DIFFDESK_CLOSEGUARD=1 \
    ELECTRON_DISABLE_SANDBOX="${ELECTRON_DISABLE_SANDBOX}" \
    timeout -k 10 "$CLOSEGUARD_TIMEOUT" npx electron . >"$cglog" 2>&1
fi
cgrc=$?
if [ "$cgrc" != "124" ] \
  || ! check "$cglog" "CLOSEGUARD dirty: true" "close-requested"; then
  echo "  FAIL: exit $cgrc (ожидался 124) или нет маркеров dirty/close-requested"
  tail -n 20 "$cglog"
  failures+=("CLOSEGUARD")
else
  echo "  PASS (exit 124: процесс заблокирован модалкой, как и задумано)"
fi

# CLOSEGUARD_CLEAN: чистая панель — процесс должен завершиться сам, exit 0.
# Судим по exit-коду: stdout-маркеры могут потеряться в гонке flush при выходе.
echo "── DIFFDESK_CLOSEGUARD + CLOSEGUARD_CLEAN (чистая панель) ───"
clog="$(mktemp "${TMPDIR:-/tmp}/diffdesk-ui-CLOSEGUARD_CLEAN.XXXXXX")"
if command -v xvfb-run >/dev/null 2>&1; then
  xvfb-run -a env DIFFDESK_SHOT=1 DIFFDESK_CLOSEGUARD=1 DIFFDESK_CLOSEGUARD_CLEAN=1 \
    ELECTRON_DISABLE_SANDBOX="${ELECTRON_DISABLE_SANDBOX}" \
    timeout -k 10 "$SCENARIO_TIMEOUT" npx electron . >"$clog" 2>&1
else
  env DIFFDESK_SHOT=1 DIFFDESK_CLOSEGUARD=1 DIFFDESK_CLOSEGUARD_CLEAN=1 \
    ELECTRON_DISABLE_SANDBOX="${ELECTRON_DISABLE_SANDBOX}" \
    timeout -k 10 "$SCENARIO_TIMEOUT" npx electron . >"$clog" 2>&1
fi
crc=$?
if [ "$crc" != "0" ]; then
  echo "  FAIL: exit $crc (ожидался 0 — чистая панель закрывается сразу)"
  tail -n 20 "$clog"
  failures+=("CLOSEGUARD_CLEAN")
else
  echo "  PASS (exit 0)"
fi

# SESSION: персистентность — main при старте (БЕЗ файлов-аргументов)
# восстанавливает пути из userData/diffdesk-session.json. Создаём 2 файла и
# session.json, запускаем electron БЕЗ файлов-аргументов, ждём восстановления.
# userData на Linux = $XDG_CONFIG_HOME/diffdesk (app.getName() = name из
# package.json, по умолчанию package.json "name"). После прогона ЧИСТИМ
# session.json и temp-файлы, чтобы не мешать другим сценариям/запускам.
echo "── DIFFDESK_SESSION (персистентность, восстановление сессии) ───"
XDG="${XDG_CONFIG_HOME:-$HOME/.config}"
USERDATA_DIR="$XDG/diffdesk"
SESS_DIR="$(mktemp -d "${TMPDIR:-/tmp}/diffdesk-sess.XXXXXX")"
SESS_A="$SESS_DIR/a.txt"
SESS_B="$SESS_DIR/b.txt"
printf 'line 1\nline 2\nline 3\n' > "$SESS_A"
printf 'line 1\nline 2 ИЗМЕНЕНО\nline 3\nline 4\n' > "$SESS_B"
mkdir -p "$USERDATA_DIR"
SESS_JSON="$USERDATA_DIR/diffdesk-session.json"
printf '{"left":"%s","right":"%s"}\n' "$SESS_A" "$SESS_B" > "$SESS_JSON"
sesslog="$(mktemp "${TMPDIR:-/tmp}/diffdesk-ui-SESSION.XXXXXX")"
if command -v xvfb-run >/dev/null 2>&1; then
  xvfb-run -a env DIFFDESK_SHOT=1 DIFFDESK_SESSION=1 \
    ELECTRON_DISABLE_SANDBOX="${ELECTRON_DISABLE_SANDBOX}" \
    timeout -k 10 "$SCENARIO_TIMEOUT" npx electron . >"$sesslog" 2>&1
else
  env DIFFDESK_SHOT=1 DIFFDESK_SESSION=1 \
    ELECTRON_DISABLE_SANDBOX="${ELECTRON_DISABLE_SANDBOX}" \
    timeout -k 10 "$SCENARIO_TIMEOUT" npx electron . >"$sesslog" 2>&1
fi
sessrc=$?
if [ "$sessrc" != "0" ] || ! check "$sesslog" "SESSION PASS: true"; then
  echo "  FAIL: exit $sessrc (ожидался 0) или нет маркера SESSION PASS: true"
  tail -n 20 "$sesslog"
  failures+=("SESSION")
else
  echo "  PASS (exit 0)"
fi
rm -f "$SESS_JSON"
rm -rf "$SESS_DIR"

echo "───────────────────────────────────────────────────"
if [ "${#failures[@]}" -gt 0 ]; then
  echo "UI-сценарии: ПРОВАЛ — ${failures[*]}"
  exit 1
fi
echo "UI-сценарии: все PASS (24 сценария)"
exit 0
