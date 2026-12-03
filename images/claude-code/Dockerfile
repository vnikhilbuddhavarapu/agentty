# Build context: images/
FROM node:24-trixie-slim

ENV LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    TERM=xterm-256color \
    COLORTERM=truecolor

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        tmux git ripgrep ca-certificates curl less nano vim locales python3 procps \
    && rm -rf /var/lib/apt/lists/*

# The package's install script puts the native binary in place, so scripts must run.
RUN npm install --global @anthropic-ai/claude-code@2.1.308

COPY --from=docker.io/cloudflare/sandbox:1.0.1 /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim
COPY shared/tmux.conf /etc/tmux.conf

WORKDIR /workspace
CMD ["sleep", "infinity"]
