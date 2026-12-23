#!/bin/bash
# Запускает приложение в симуляторе iPhone и снимает каждый экран: ci/simulator.sh <Tarmaq.app> <папка>
set -euo pipefail
app=$1
out=$2
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$out"
report="$out/report.jsonl"
: > "$report"

udid=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
found = [d for r, ds in json.load(sys.stdin)["devices"].items() if "iOS" in r for d in ds if d["name"].startswith("iPhone")]
print(found[-1]["udid"])')
xcrun simctl boot "$udid"
xcrun simctl bootstatus "$udid" -b > /dev/null
xcrun simctl install "$udid" "$app"
xcrun simctl privacy "$udid" grant camera kz.tarmaq.app

trap 'kill $(jobs -p) 2>/dev/null || true' EXIT
python3 "$here/page_server.py" 3000 home "$report" &
ready() { # порт: проверка начинается, только когда страница отвечает
  curl -sf --retry 20 --retry-delay 1 --retry-all-errors --max-time 5 -o /dev/null "http://localhost:$1/api/public/hello" ||
    { echo "Проверочный сервер не отвечает: $1"; exit 1; }
}
ready 3000
port=8100
shot() { # имя экрана, пауза, параметры запуска
  local name=$1 pause=$2
  shift 2
  xcrun simctl launch --terminate-running-process "$udid" kz.tarmaq.app "$@" -AppleLocale ru_KZ > "$out/launch.txt"
  sleep "$pause"
  xcrun simctl io "$udid" screenshot "$out/$name.png" 2> /dev/null
  # Приложение должно быть живо: падение при запуске видно только так
  kill -0 "$(awk '{print $2}' "$out/launch.txt")" || { echo "Приложение упало: $name"; exit 1; }
}

shot connect 15
shot error 8 -server http://localhost:8099
for scene in bridge camera settings save print confirm; do
  port=$((port + 1))
  python3 "$here/page_server.py" "$port" "$scene" "$report" &
  ready "$port"
  shot "$scene" 8 -server "http://localhost:$port"
done

cat "$report"
python3 - "$report" <<'P'
import json, sys
rows = [json.loads(line) for line in open(sys.argv[1], encoding="utf-8")]
info = next(r["data"] for r in rows if r["kind"] == "info")
assert info["platform"] == "ios", info
assert "TarmaqApp/" in info["agent"], info
assert "maximum-scale" in info["viewport"], info
assert float(info["top"].removesuffix("px")) > 0, info
# Окно печати ещё открыто: страница не должна решить, что печать закончена
assert not [r for r in rows if r["kind"] == "afterprint"], "afterprint пришёл раньше времени"
print("Мост со страницей работает")
P
