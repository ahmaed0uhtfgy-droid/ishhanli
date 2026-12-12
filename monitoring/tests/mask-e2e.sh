#!/bin/bash
# اختبار تكامل حقيقي لمسح الأسرار: Loki + Alloy فعليين، سطور لوجات فيها أسرار، ثم فحص إن مفيش سر اتخزّن.
# التشغيل:  TOOLS=/path/with/loki-linux-amd64+alloy-linux-amd64  bash tests/mask-e2e.sh
# (الباينريز من https://github.com/grafana/loki/releases و https://github.com/grafana/alloy/releases)
set -u
: "${TOOLS:?حدد TOOLS=مجلد فيه loki-linux-amd64 و alloy-linux-amd64}"
M="$(cd "$(dirname "$0")/.." && pwd)"; W=$(mktemp -d); mkdir -p "$W/logs" "$W/lk" "$W/al"
sed -e "s#/loki#$W/lk#g" -e 's#http_listen_port: 3100#http_listen_port: 13100#' -e 's#grpc_listen_port: 9096#grpc_listen_port: 19096#' "$M/loki/loki-config.yml" > "$W/loki.yml"
sed -e 's#http://loki:3100#http://127.0.0.1:13100#' -e "s#/logs/app-errors.jsonl#$W/logs/app-errors.jsonl#" "$M/alloy/config.alloy" > "$W/alloy.alloy"
LOGDIR="$W/logs" python3 "$M/tests/mask-gen.py"
setsid nohup "$TOOLS/loki-linux-amd64" -config.file="$W/loki.yml" >"$W/loki.log" 2>&1 </dev/null & LK=$!
sleep 6
setsid nohup "$TOOLS/alloy-linux-amd64" run "$W/alloy.alloy" --server.http.listen-addr=127.0.0.1:12399 --storage.path="$W/al" --disable-reporting >"$W/alloy.log" 2>&1 </dev/null & AL=$!
sleep 14
S=$(date -d '-10 minute' +%s)000000000; E=$(date -d '+1 minute' +%s)000000000
curl -s -m 10 -G 127.0.0.1:13100/loki/api/v1/query_range --data-urlencode 'query={job="ishhanli"}' --data-urlencode "start=$S" --data-urlencode "end=$E" --data-urlencode 'limit=100' > "$W/result.json"
kill $AL $LK 2>/dev/null; sleep 2; kill -9 $AL $LK 2>/dev/null
python3 - "$W/result.json" <<'PY'
import json,sys
d=json.load(open(sys.argv[1])); lines=[l for s in d['data']['result'] for _,l in s['values']]
secrets=['hunter2secret','abc123def456ghi789','SUPERSECRETTOKEN','eyJhbGciOiJIUzI1NiJ9','SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV','29901011234567','AKIA_SECRET_VALUE_1','cookie_secret_abc','MIIEvQIBADANBg','s3cr3tvalue123']
t='\n'.join(lines); leaked=[x for x in secrets if x in t]
print(f'lines stored: {len(lines)} (expected 10) | leaked: {leaked or "none"} | plain text kept: {"Firestore timeout after 5000ms" in t}')
sys.exit(0 if len(lines)==10 and not leaked and 'Firestore timeout after 5000ms' in t else 1)
PY
rc=$?; rm -rf "$W"; exit $rc
