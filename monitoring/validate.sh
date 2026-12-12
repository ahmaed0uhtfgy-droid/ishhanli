#!/bin/bash
# فحص كل الـconfigs بالأدوات الرسمية من صور Docker (مش محتاج تنزّل حاجة): bash validate.sh
set -e; cd "$(dirname "$0")"
echo "== compose";        docker compose config -q && echo ok
echo "== prometheus config + rules + rule tests"
docker run --rm -v "$PWD/prometheus:/etc/prometheus:ro" --entrypoint promtool prom/prometheus:v3.17.0 check config /etc/prometheus/prometheus.yml
docker run --rm -v "$PWD/prometheus:/etc/prometheus:ro" -w /etc/prometheus --entrypoint promtool prom/prometheus:v3.17.0 test rules tests/rules.test.yml
echo "== alertmanager";  T=$(mktemp); echo -n x > "$T.pw"
sed -e 's|__SMTP_HOST__|smtp.example.com|;s|__SMTP_PORT__|587|;s|__SMTP_USER__|u|;s|__ALERT_FROM__|a@b.c|;s|__ALERT_TO__|a@b.c|' alertmanager/alertmanager.yml.tmpl > "$T"
docker run --rm -v "$T:/am.yml:ro" -v "$T.pw:/run/secrets/smtp_password:ro" -v "$PWD/alertmanager/templates:/etc/alertmanager/templates:ro" --entrypoint amtool prom/alertmanager:v0.35.1 check-config /am.yml
echo "== blackbox";      docker run --rm -v "$PWD/blackbox:/c:ro" prom/blackbox-exporter:v0.30.0 --config.check --config.file=/c/blackbox.yml
echo "== loki";          docker run --rm -v "$PWD/loki:/c:ro" grafana/loki:3.7.11 -config.file=/c/loki-config.yml -verify-config
echo "== alloy";         docker run --rm -v "$PWD/alloy:/c:ro" grafana/alloy:v1.22.1 validate /c/config.alloy
echo "كله تمام ✅"
