ARG BUN_VERSION=1.1.42
ARG ALPINE_VERSION=3.20

FROM oven/bun:${BUN_VERSION}-alpine AS build
WORKDIR /app
COPY package.json bun.lock* bun.lockb* ./
RUN bun install --frozen-lockfile
COPY tsconfig.json ./
COPY src ./src
COPY migrations ./migrations
COPY public ./public
COPY tests ./tests
# Compile on musl so the binary matches the alpine runtime.
RUN bun test && bun build --compile --minify src/main.ts --outfile /out/kulakan-service
RUN mkdir -p /out/data /out/backups

FROM alpine:${ALPINE_VERSION}
WORKDIR /app
RUN apk add --no-cache libstdc++ libgcc && adduser -D -H -u 10001 app
COPY --from=build /out/kulakan-service /usr/local/bin/kulakan-service
COPY --from=build /app/public /app/public
COPY --from=build --chown=10001:10001 /out/data /data
COPY --from=build --chown=10001:10001 /out/backups /backups
USER 10001
ENV NODE_ENV=production PORT=3001 DATABASE_PATH=/data/kulakan.sqlite
VOLUME ["/data", "/backups"]
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=3s CMD ["kulakan-service","healthcheck"]
ENTRYPOINT ["kulakan-service"]
CMD ["serve"]
