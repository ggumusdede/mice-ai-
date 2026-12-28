# syntax=docker/dockerfile:1
# MICE AI Operations OS — PostgreSQL 16 + pgBackRest (continuous WAL archiving / point-in-time recovery, docs/15 §6.2).
# Build context: docker/db   (docker compose builds it as the `db` service image mice-db:<tag>).
#
# Versions are pinned here (change them deliberately, then `docker compose build db`):
#   PG_IMAGE            postgres:16.16-alpine3.25 — same major (16) and Alpine line as the former `postgres:16-alpine`, so an
#                       existing pgdata volume starts unchanged (musl collation, no initdb). Minor updates: bump 16.x here.
#   PGBACKREST_VERSION  2.60.1 — Alpine 3.25 community package (pgbackrest-2.60.1-rN). Only the binary is copied into the
#                       server image: the Alpine package depends on Alpine's own `postgresql` server, which we do not want
#                       next to the official image's /usr/local build.
ARG PG_IMAGE=postgres:16.16-alpine3.25
ARG ALPINE_IMAGE=alpine:3.25

# ---------------------------------------------------------------- pgBackRest binary from the signed Alpine package
FROM ${ALPINE_IMAGE} AS pgbackrest
ARG PGBACKREST_VERSION=2.60.1
RUN apk add --no-cache "pgbackrest~${PGBACKREST_VERSION}" \
 && pgbackrest version | grep -qx "pgBackRest ${PGBACKREST_VERSION}"

# ---------------------------------------------------------------- server image
FROM ${PG_IMAGE}
ARG PGBACKREST_VERSION=2.60.1
# runtime libraries of the pgbackrest binary (libpq: Alpine's client library, ABI-stable, talks to the v16 server)
RUN apk add --no-cache libpq libxml2 lz4-libs zstd-libs libbz2 yaml libssh2 openssl zlib \
 && install -d -o postgres -g postgres -m 750 /var/lib/pgbackrest /var/log/pgbackrest /etc/pgbackrest \
 && install -d -o postgres -g postgres -m 700 /var/spool/pgbackrest
COPY --from=pgbackrest /usr/bin/pgbackrest /usr/local/bin/pgbackrest
COPY pgbackrest-conf.sh /usr/local/bin/mice-pgbackrest-conf
COPY db-entrypoint.sh /usr/local/bin/mice-db-entrypoint
RUN chmod 755 /usr/local/bin/mice-pgbackrest-conf /usr/local/bin/mice-db-entrypoint \
 && pgbackrest version | grep -qx "pgBackRest ${PGBACKREST_VERSION}"
ENTRYPOINT ["mice-db-entrypoint"]
CMD ["postgres"]
