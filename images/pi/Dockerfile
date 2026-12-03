# Build context: images/
FROM node:24-trixie-slim

ENV LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    TERM=xterm-256color \
    COLORTERM=truecolor

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        tmux git ripgrep ca-certificates curl less nano vim locales python3 procps fd-find \
    && rm -rf /var/lib/apt/lists/*

RUN npm install --global --ignore-scripts @earendil-works/pi-coding-agent@0.87.1 \
    && ln -s /usr/bin/fdfind /usr/local/bin/fd

COPY --from=docker.io/cloudflare/sandbox:1.0.1 /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim
COPY shared/tmux.conf /etc/tmux.conf

WORKDIR /workspace
CMD ["sleep", "infinity"]
