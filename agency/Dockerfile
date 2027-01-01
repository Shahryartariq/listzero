# The runner's own machine. Build it from the repository's root; agency/compose.yaml does.
FROM node:22-bookworm-slim

# bubblewrap and socat are the sandbox that every command of an agent runs in.
RUN apt-get update \
  && apt-get install -y --no-install-recommends bubblewrap ca-certificates git procps ripgrep socat \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY agency/package.json agency/package-lock.json agency/
RUN npm ci --ignore-scripts --no-audit --no-fund && npm rebuild esbuild && npm ci --prefix agency --no-audit --no-fund && npm cache clean --force

ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers
RUN npx playwright install --with-deps chromium && rm -rf /var/lib/apt/lists/*

COPY . .

# The runner is root and holds the keys. Agents are this user: they can't read the runner's memory, settings or files.
RUN useradd --uid 1500 --create-home agent && mkdir /work && chown agent:agent /work
ENV AGENCY_WORK_DIR=/work AGENCY_AGENT_UID=1500 AGENCY_AGENT_HOME=/home/agent
VOLUME /work

CMD ["node", "--import", "tsx", "agency/src/main.ts"]
