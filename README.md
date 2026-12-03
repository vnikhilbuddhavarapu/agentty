# agentty

Coding agents in a private sandbox, in your browser.

agentty is a demo of running coding agents — [Claude Code](https://docs.anthropic.com/en/docs/claude-code), [Codex](https://developers.openai.com/codex), [OpenCode](https://opencode.ai), [Pi](https://github.com/earendil-works/pi) and [Gemini CLI](https://github.com/google-gemini/gemini-cli) — inside isolated containers on Cloudflare, with a full terminal in the browser. Each user gets their own sandbox per agent; credentials never enter the sandbox.

It is a demo project, not a supported product.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/vnikhilbuddhavarapu/agentty)

## How it uses Cloudflare

| Piece                                                                                                                         | What it does here                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Workers](https://developers.cloudflare.com/workers/)                                                                         | Serves the React app and the API, and routes each terminal WebSocket to the caller's sandbox.                                                                                                                                                                                                            |
| [Containers](https://developers.cloudflare.com/containers/)                                                                   | One container image per agent; each sandbox runs the agent in tmux. Outbound traffic is intercepted by the Worker, which applies the sandbox's firewall (locked, allowlist or open).                                                                                                                     |
| [Container snapshots](https://developers.cloudflare.com/containers/guides/snapshots/)                                         | A sandbox's files are saved before it sleeps or stops and restored on the next launch, so agents resume their conversations.                                                                                                                                                                             |
| [Durable Objects](https://developers.cloudflare.com/durable-objects/)                                                         | One per user and agent schedules its container (start, idle sleep alarms, snapshots, activity log); others keep each user's registry and the owner's settings.                                                                                                                                           |
| [R2](https://developers.cloudflare.com/r2/)                                                                                   | Optional backups of `/workspace` and agent state, stored under each user's own prefix and expired after 90 days by a lifecycle rule.                                                                                                                                                                     |
| [Access](https://developers.cloudflare.com/cloudflare-one/access-controls/)                                                   | Signs users in on the app's custom domain. The Worker verifies the Access JWT and uses the identity for everything else.                                                                                                                                                                                 |
| [Access service tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) | The Worker adds them to model requests, so the gateway domains only accept traffic from agentty.                                                                                                                                                                                                         |
| [AI Gateway](https://developers.cloudflare.com/ai-gateway/)                                                                   | Each agent talks to its own gateway custom domain (`<agent>.<GATEWAY_DOMAIN>`). Models are billed through [Unified Billing](https://developers.cloudflare.com/ai-gateway/features/unified-billing/) and capped with [spend limits](https://developers.cloudflare.com/ai-gateway/features/spend-limits/). |
| [Custom metadata](https://developers.cloudflare.com/ai-gateway/observability/custom-metadata/)                                | The Worker tags every model request with the user's email, agent, sandbox and session, so gateway logs and spend limits are per user.                                                                                                                                                                    |
| [Workers AI](https://developers.cloudflare.com/workers-ai/)                                                                   | Open models for OpenCode and Pi, through the same gateway.                                                                                                                                                                                                                                               |

MCP servers can be added per user (public, header credentials, or OAuth 2.1 such as a [Cloudflare MCP server portal](https://developers.cloudflare.com/cloudflare-one/access-controls/ai-controls/mcp-portals/)); the Worker adds each user's credentials and logs every tool call.

## Deploy

You need a Cloudflare account with Workers Paid (for Containers), a zone for the custom domains, and Zero Trust.

1. **AI Gateway:** create a gateway and add one custom domain per agent: `claude-code.`, `codex.`, `opencode.`, `pi.` and `gemini.` + your `GATEWAY_DOMAIN`. Protect them with an Access application that allows a service token (Service Auth).
2. **Access:** create a self-hosted application on the app's domain (`APP_DOMAIN`) and note its AUD tag.
3. **Deploy:** use the button above, or clone and run:
   ```sh
   npm ci
   # .deploy.env: APP_DOMAIN, ACCESS_TEAM_DOMAIN, ACCESS_AUD, GATEWAY_DOMAIN, OWNER_EMAILS
   npm run configure                # writes wrangler.deploy.jsonc (gitignored)
   npx wrangler secret put ACCESS_SERVICE_TOKEN_ID
   npx wrangler secret put ACCESS_SERVICE_TOKEN_SECRET
   npm run deploy
   ```
   With the button, set the same values in the Worker's variables and add your custom domain to the Worker afterwards.

The container images are built from `images/*/Dockerfile` during deploy and pushed to your account's registry.

## Develop

```sh
npm ci
cp .dev.vars.example .dev.vars   # fill the token; uncomment the local-only lines
npm run dev -- --port 5199       # http://localhost:5199 (Docker must be running)
npm run check                    # lint, format, typecheck, tests
```

CI (`.github/workflows/ci.yml`) runs the same checks on every push to `main`, then deploys when the repository's Actions variables and secrets are set.
