# exporter اشحنلي: Node 22 من غير dependencies، مستخدم غير root. /logs بيتملك للمستخدم عشان الـvolume الجديد يورث الصلاحية.
FROM node:22.12-alpine3.21
WORKDIR /app
RUN mkdir -p /logs && chown node:node /logs
COPY exporter.mjs ./
USER node
EXPOSE 9120
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:9120/healthz || exit 1
CMD ["node", "exporter.mjs"]
