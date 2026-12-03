# agents-flows

**agents-flows** is a full-stack multi-agent orchestration studio built with React, Express, and SQLite. It lets you configure LLM providers and models, build specialized agents with Handlebars system prompts, organize teams across four workflow patterns (`orchestrator`, `sequential`, `router`, `custom_dag`), attach native tools, progressive-disclosure Skills, and MCP servers, manage scoped agent memories and a SQL-queryable Knowledge Base, and stream live multi-agent sessions with human-in-the-loop tool approvals.

---

## Key Features

- **Multi-Provider LLM Layer**: Supports OpenAI-compatible APIs (OpenAI, llama.cpp, LM Studio), Anthropic, Google Gemini (`@google/genai`), Ollama, and a deterministic scriptable `Fake LLM` provider for offline testing and demos.
- **Model Discovery & Capability Sync**: Fetch models from any configured provider, inspect inferred capabilities (`llm`, `embedder`, `reranker`, context window, reasoning, vision, tool calling), and selectively import without overwriting user-edited model specs.
- **Four Workflow Topologies**:
  - `orchestrator`: Entry agent delegates tasks (`delegate_to`) or sends questions (`message_to`) synchronously to team contacts.
  - `sequential`: Ordered pipeline passing output from step `N` to step `N+1`.
  - `router`: Entry triage agent routes directly to the best specialist via `route_to`.
  - `custom_dag`: Conditional directed graph evaluated via edge conditions (e.g., `REVISION_NEEDED`, `APPROVED`, `default`) with an interactive node/edge editor.
- **6-Step Sequential Tool Pipeline & Approvals**:
  1. Verify tool assignment on the calling agent.
  2. Parse & validate inputs with Zod schemas.
  3. Enforce dynamic approval checks (`tools.require_approval` or per-input gates such as write SQL in `knowledge_sql`).
  4. Pause execution and emit SSE `approval_required` until the user approves/rejects (with an optional user note injected into the tool message).
  5. Execute inside configured workspace/security boundaries.
  6. Persist and emit structured `tool_result` frames.
- **20 Built-In Tools**: `delegate_to`, `message_to`, `create_subagent` (anti-privilege-escalation subset enforcement), `bash`, `read_file`, `list`, `update_file`, `find_in_file`, `replace_in_file`, `fetch_url`, `search_web`, `add_memory`, `search_memories`, `update_memory`, `delete_memory`, `remind_me`, `calculate`, `knowledge_sql`, `use_skill`, and `run_skill_script`.
- **Progressive-Disclosure Skills (`SKILL.md`)**: Auto-synced from `data/skills/<slug>/` via `chokidar`, or created/imported via URL, `.md`, or `.zip` upload.
- **MCP Server Integration**: Supports `stdio`, `streamable_http`, and `sse` transports via `@modelcontextprotocol/sdk` with connection pooling, idle eviction, tool caching, per-agent allowlists, and `mcp__<server>__<tool>` namespacing.
- **Scoped Memories & Knowledge Base**: Agents store deduplicated memories via `remind_me` → `memories_agent` (scoped strictly to the requesting agent), alongside a hierarchical category/tag/article Knowledge Base with cycle-prevention triggers and restricted `knowledge_sql`.
- **Real-Time SSE & Terminal Observability**: Live token/reasoning/handoff/tool streaming to the UI and structured timestamped logs in the terminal (with sensitive keys automatically redacted).

---

## Tech Stack

- **Frontend**: React 19, Vite, Tailwind CSS v4, Lucide React
- **Backend**: Node.js (`v22+`), Express, TypeScript (`tsx` in dev, native Node in prod)
- **Database**: SQLite (`better-sqlite3` + `knex` + `sqlite-vec`) with triggers and foreign-key constraints
- **Validation & Templating**: Zod v4, Handlebars
- **Protocols & Tooling**: `@google/genai`, `@modelcontextprotocol/sdk`, `chokidar`, `cheerio`, `turndown`, `mathjs`, `adm-zip`, `multer`
- **Testing**: Vitest + Supertest

---

## Project Structure

```text
.
├── server.ts                         # Entry point (Express + Vite dev middleware / static prod)
├── src/
│   ├── App.tsx                       # SPA router & shell
│   ├── index.css                     # Tailwind v4 theme variables (dark/light)
│   ├── client/
│   │   ├── api.ts                    # REST & SSE fetch client
│   │   ├── components/               # Layout, DataTable, UI primitives, DagEditor
│   │   ├── context/                  # ThemeContext
│   │   └── pages/                    # Providers, Models, Agents, Teams, Sessions, Tools, Skills, MCPs, KB, Memories, Settings
│   └── server/
│       ├── app.ts                    # Express app factory & runtime wiring
│       ├── config/                   # env.ts & logger.ts
│       ├── db/                       # database.ts, schema.ts (tables + triggers), seed.ts
│       ├── engine/                   # workflowRunner.ts, promptRenderer.ts, sseBroker.ts
│       ├── mcps/                     # McpManager (connection pool + tool sync)
│       ├── providers/                # OpenAI, Anthropic, Google, Ollama, Fake adapters
│       ├── routes/                   # Modular Express routers + error handler
│       ├── services/                 # security.ts, fetchUrl.ts, searchWeb.ts, knowledgeSql.ts
│       ├── skills/                   # SkillsManager (chokidar + ZIP/URL/MD import)
│       └── tools/                    # BaseTool, ToolRegistry, builtin/*.ts (20 tools)
├── tests/
│   ├── db/                           # Schema & SQLite trigger tests
│   ├── tools/                        # 6-step tool pipeline, approval, & SQL allowlist tests
│   ├── engine/                       # Multi-agent workflows, subagents, skills, timeout exemption tests
│   └── api/                          # Supertest REST + SSE integration tests
├── srs.md                            # Software Requirements Specification
├── user-manual.md                    # End-user guide
└── package.json
```

---

## Quick Start

### 1. Prerequisites
- **Node.js 22+** and **npm**

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure Environment (Optional)
Copy `.env.example` to `.env` if you want to provide environment defaults (API keys can also be saved per provider directly in the UI):

```bash
cp .env.example .env
```

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP server port |
| `NODE_ENV` | `development` | `development` attaches Vite middleware; `production` serves `dist/` |
| `DATA_DIR` | `./data` | Base directory for SQLite DB, skills, uploads, and custom tools |
| `DB_PATH` | `./data/app.sqlite` | SQLite database file path |
| `GEMINI_API_KEY` | *(optional)* | Fallback key for Google Gemini if provider `api_key` is empty |
| `LOG_LEVEL` | *(active)* | Set `LOG_LEVEL=silent` to suppress terminal logs, or `LOG_LEVEL=info` to force logs during tests |

### 4. Run in Development
```bash
npm run dev
```
Open `http://localhost:3000` in your browser.

### 5. Build & Run in Production
```bash
npm run build
npm start
```

### 6. Run Tests & Typecheck
```bash
npm test       # Run Vitest suite (tests/)
npm run lint   # Run TypeScript check (tsc --noEmit)
```

---

## Seeded Real-World Examples

On first launch, **agents-flows** seeds 7 providers (including `Fake LLM`), 20 built-in tools, Knowledge Base playbooks, Skills (`engineering-code-review`, `adversarial-critique-rubric`), and ready-to-run teams covering all 4 workflow types:

1. **ApexSoft Engineering (Software Company)** (`orchestrator`)
   - *Team*: `Engineering Manager` → `Tech Architect`, `Backend Engineer`, `Frontend Engineer`, `QA & Security Reviewer`
   - *Use case*: End-to-end feature planning, architecture, workspace code edits, and QA security review.
2. **Editorial & Critique Studio (Sequential)** (`sequential`)
   - *Team*: `Content Strategist` → `Critique Agent` → `Final Editor`
   - *Use case*: Multi-pass writing and adversarial critique pipeline.
3. **Product Operations Triage (Router)** (`router`)
   - *Team*: `Triage Router` → `Incident Commander` | `Financial Analyst` | `Knowledge Librarian`
   - *Use case*: Zero-friction intake routing to domain specialists.
4. **Quality-Gated Review Loop (Custom DAG)** (`custom_dag`)
   - *Team*: `Solution Proposer` → `Technical Critique Agent` → `Refiner & Hardener` (on `REVISION_NEEDED`) or `Release Sign-Off` (on `APPROVED`).
   - *Use case*: Conditional approval gate for technical proposals.

All seeded teams start on `fake-llm` so you can inspect and run sessions immediately, and can be switched to any real provider model from the **Agents** screen.

---

## Extending Tools & Skills

- **Custom Tools**: Drop a `.ts` / `.js` / `.mjs` module exporting a default `BaseTool` subclass into `data/tools/`. The file watcher automatically validates its Zod schema and registers it in the `tools` table.
- **Custom Skills**: Create a folder `data/skills/<slug>/SKILL.md` with YAML frontmatter (`name`, `description`) plus optional `scripts/` and `references/` subfolders, or upload a `.md`/`.zip` package in the **Skills** UI.

---

## Security Controls

- **API Key Protection**: Provider secrets are persisted server-side and masked (`xxxx••••yyyy`) in API responses. Sensitive keys (`api_key`, `token`, `password`, `authorization`) are redacted in terminal logs.
- **Workspace Containment**: `read_file`, `list`, `update_file`, `find_in_file`, `replace_in_file`, `bash`, skill extraction, and file uploads strictly enforce path resolution inside configured workspace/data roots.
- **SSRF Guard**: `fetch_url` and URL imports reject non-HTTP(S) schemes and private/loopback/link-local IP ranges.
- **Restricted Knowledge SQL**: `knowledge_sql` parses statements and restricts access exclusively to `categories`, `tags`, `articles`, and `articles_tags`, automatically triggering user approval for writes (`INSERT`, `UPDATE`, `DELETE`).
- **Subagent Least Privilege**: `create_subagent` verifies that every tool granted to a child subagent is a strict subset of the creating agent's tools.
