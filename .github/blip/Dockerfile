# The linuxserver image of one release with a rebuilt web UI, see README.md.
ARG TAG
FROM lscr.io/linuxserver/sonarr:${TAG}

LABEL org.opencontainers.image.source="https://github.com/schnillerman/sonarr-ping"

# Fails if a later base image moves the UI folder.
RUN test -f /app/sonarr/bin/UI/index.html && rm -rf /app/sonarr/bin/UI
COPY ui/ /app/sonarr/bin/UI/
