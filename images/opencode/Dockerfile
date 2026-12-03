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

# The baseline x64 binary runs on every x64 CPU, including under emulated builds.
RUN npm install --global --ignore-scripts opencode-linux-x64-baseline@1.19.4 \
    && ln -s /usr/local/lib/node_modules/opencode-linux-x64-baseline/bin/opencode /usr/local/bin/opencode

COPY --from=docker.io/cloudflare/sandbox:1.0.1 /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim
COPY shared/tmux.conf /etc/tmux.conf

WORKDIR /workspace
CMD ["sleep", "infinity"]
