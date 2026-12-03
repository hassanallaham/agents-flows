# agents-flows

**agents-flows** is a full-stack multi-agent and visual AI workflow orchestration studio built with React 19, Express, `@xyflow/react`, and SQLite (`sqlite-vec`). It lets you configure LLM, embedder, and reranker providers; build specialized agents with Handlebars system prompts; visually wire system architectures and execution graphs in an n8n-style Studio; compose multi-team workflows with conditional `If-Else` branches and bounded loops; attach 20 built-in tools, progressive-disclosure Skills, and MCP servers; query a hybrid vector/lexical Knowledge Base; and test workflows live through a floating multi-turn chat window with human-in-the-loop tool approvals.

---

## Key Features

- **Visual Workflow Studio (`@xyflow/react` v13 + `@dagrejs/dagre` + `zustand`)**:
  - Drag-and-drop creation, editing, selection, and wiring of **Start Trigger**, **Provider**, **Model (`llm` / `embedder` / `reranker`)**, **Tool**, **Memory Store**, **Knowledge Retriever**, **Agent**, **Team**, and **If-Else Branch** nodes.
  - **n8n Dual-Port Topology**: Top/Bottom typed structural ports bind infrastructure and capabilities (`Provider → Model`, `Model → Agent`, `Tool → Agent`, `Memory Store → Agent`, `Embedder/Ranker → Memory Store & Retriever`, `Agent ↔ Team`), while Left/Right execution ports orchestrate runtime flow (`Start → Agents/Teams/Retrievers → If-Else → Next`, **Agent ↔ Agent loops**, **Team ↔ Team loops**, and **Team → Team chaining**).
  - **Layer Modes & Collapsible Panels**: Switch instantly between **All Layers**, **Execution Flow**, and **Architecture**; collapse the main navigation sidebar, Node Library, or Inspector column; export/import JSON graphs; and auto-layout with Dagre.
  - **Per-Node Instance Overrides & Reusable Workflows**: Override `model`, `temperature`, or `system_prompt` per workflow node without altering shared base Agents; version, clone, validate, and run saved workflows directly in Sessions.
  - **Floating Multi-Turn Test & Chat Window**: Launch a draggable popup from the **Test Workflow** button next to **Save** to chat with the active workflow across turns while watching live node/edge highlights and approving tool calls inline.
- **Deterministic Loops & Multi-Case `If-Else` Evaluators**: Evaluate ordered branches via `keyword`, `json_path`, `regex`, `numeric_compare`, or `llm_rubric` with mandatory `maxIterations` (`1–20`) safety caps and bounded `{{workflow.iteration}}` / `{{workflow.lastOutput}}` / `{{workflow.historySummary}}` context.
- **Vector Indexing & Hybrid RAG (`sqlite-vec`)**: Chunk and index Knowledge Base articles and Agent Memories into `sqlite-vec` virtual tables, supporting `hybrid`, `vector`, and `lexical` search with optional reranking on **Knowledge Retriever** nodes and `agents_memory_configs` (`persistent`, `session_buffer`, or `hybrid` auto-recall).
- **Multi-Provider LLM Layer**: Supports OpenAI-compatible APIs (OpenAI, llama.cpp, LM Studio), Anthropic, Google Gemini (`@google/genai`), Ollama, plus deterministic offline `Fake LLM` chat, embedding (`fake-embedder`), and reranking (`fake-reranker`) models.
- **Model Discovery & Capability Sync**: Fetch models from any configured provider, inspect inferred specs (`llm`, `embedder`, `reranker`, context window, reasoning, vision, tool calling), and import without overwriting user-edited fields.
- **Four Team Workflow Topologies**: `orchestrator` (`delegate_to` / `message_to`), `sequential`, `router` (`route_to`), and `custom_dag`, each with configurable `output_contract` (`last_message`, `entry_agent_final`, `structured_json`) for cross-team composition.
- **6-Step Sequential Tool Pipeline & Approvals**: Authorization, Zod schema validation, dynamic approval pausing (`approval_required` SSE + injected `approval_note`), sandboxed execution, and structured `tool_result` persistence across 20 built-in tools.
- **Progressive-Disclosure Skills (`SKILL.md`) & MCPs**: Auto-synced `data/skills/` bundles (`use_skill`, `run_skill_script`) and pooled `@modelcontextprotocol/sdk` (`stdio`, `streamable_http`, `sse`) servers with per-agent allowlists.
- **Real-Time SSE & Terminal Observability**: Live token/reasoning/node/edge/loop streaming to the UI and structured timestamped terminal logs with automatic secret redaction.

---

## Tech Stack

- **Frontend**: React 19, Vite, Tailwind CSS v4, `@xyflow/react` v13, `@dagrejs/dagre`, `zustand` v5, Lucide React, Motion
- **Backend**: Node.js (`v22+`), Express, TypeScript (`tsx` in dev, native Node in prod)
- **Database & Vector Search**: SQLite (`better-sqlite3` + `knex` + `sqlite-vec`) with triggers and foreign-key constraints
- **Validation & Templating**: Zod v4, Handlebars
- **Protocols & Tooling**: `@google/genai`, `@modelcontextprotocol/sdk`, `chokidar`, `cheerio`, `turndown`, `mathjs`, `adm-zip`, `multer`
- **Testing**: Vitest + Supertest

---

## Project Structure

```text
.
├── server.ts                                 # Entry point (Express + Vite dev middleware / static prod)
├── src/
│   ├── App.tsx                               # SPA router & shell
│   ├── index.css                             # Tailwind v4 theme variables (dark/light)
│   ├── client/
│   │   ├── api.ts                            # REST & SSE streaming client
│   │   ├── components/
│   │   │   ├── Layout.tsx                    # Collapsible left sidebar & mobile drawer
│   │   │   ├── DataTable.tsx                 # Searchable/filterable resource tables
│   │   │   ├── DagEditor.tsx                 # Team custom_dag editor
│   │   │   ├── UiPrimitives.tsx              # Shared UI buttons, inputs, headers, banners
│   │   │   └── workflow/
│   │   │       ├── CustomNodes.tsx           # 9 custom React Flow node types w/ live runtime status
│   │   │       ├── NodePalette.tsx           # Collapsible drag-and-drop node library
│   │   │       ├── InspectorDrawer.tsx       # Collapsible node/edge inspector & KB search tester
│   │   │       ├── EdgeGuardModals.tsx       # Quick-create entity & Reassign Starting Agent modals
│   │   │       └── WorkflowTestChatWindow.tsx # Floating draggable test & multi-turn chat popup
│   │   ├── context/                          # ThemeContext (dark default / light)
│   │   ├── pages/                            # Workflows Studio + Sessions, Teams, Agents, Providers, Models, KB, Memories, Settings
│   │   ├── store/
│   │   │   └── workflowStore.ts              # Zustand store (graph, undo/redo, catalog, SSE overlay)
│   │   └── workflow/
│   │       ├── autoLayout.ts                 # Dagre auto-layout
│   │       └── graphRules.ts                 # Port typing, connection validation, cycle detection
│   └── server/
│       ├── app.ts                            # Express app factory & runtime wiring
│       ├── config/                           # env.ts & logger.ts
│       ├── db/                               # database.ts, schema.ts (v1+v2 tables & triggers), seed.ts
│       ├── engine/
│       │   ├── workflowRunner.ts             # Team & visual workflow graph execution engine
│       │   ├── ifElseEvaluator.ts            # json_path, regex, keyword, numeric_compare, llm_rubric
│       │   ├── promptRenderer.ts             # Handlebars templates + workflow state context
│       │   └── sseBroker.ts                  # Multi-subscriber SSE & approval coordinator
│       ├── mcps/                             # McpManager (connection pool + tool sync)
│       ├── providers/                        # OpenAI, Anthropic, Google, Ollama, Fake adapters (chat/embed/rerank)
│       ├── routes/                           # Modular Express routers (/api/workflows, /api/canvas, etc.)
│       ├── services/                         # security.ts, fetchUrl.ts, searchWeb.ts, knowledgeSql.ts, vectorIndex.ts
│       ├── skills/                           # SkillsManager (chokidar + ZIP/URL/MD import)
│       └── tools/                            # BaseTool, ToolRegistry, builtin/*.ts (20 tools)
├── tests/
│   ├── db/                                   # schema-triggers.test.ts, v2-schema-workflows.test.ts
│   ├── tools/                                # pipeline.test.ts
│   ├── engine/                               # workflows.test.ts, workflow-canvas-runner.test.ts
│   └── api/                                  # routes.test.ts, workflows-routes.test.ts
├── srs.md                                    # Unified Software Requirements Specification (v2.0)
├── user-manual.md                            # End-user guide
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
Copy `.env.example` to `.env` if you want environment defaults (provider API keys can also be configured directly in the UI):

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
npm test       # Run Vitest suite (28 tests across 7 files)
npm run lint   # Run TypeScript check (tsc --noEmit)
```

---

## Seeded Real-World Examples

On first launch, **agents-flows** seeds 7 providers (including `Fake LLM` with `fake-llm`, `fake-embedder`, and `fake-reranker`), 20 built-in tools, Knowledge Base engineering/ops/finops standards, Skills (`engineering-code-review`, `adversarial-critique-rubric`), 1:1 semantic memory configs, **4 Team topologies**, **2 reusable Visual Workflow templates**, and **5 starter Sessions**:

### Teams
1. **ApexSoft Engineering (Software Company)** (`orchestrator`)
   - `Engineering Manager` → `Tech Architect`, `Backend Engineer`, `Frontend Engineer`, `QA & Security Reviewer`
2. **Editorial & Critique Studio (Sequential)** (`sequential`)
   - `Content Strategist` → `Critique Agent` → `Final Editor`
3. **Product Operations Triage (Router)** (`router`)
   - `Triage Router` → `Incident Commander` | `Financial Analyst` | `Knowledge Librarian`
4. **Quality-Gated Review Loop (Custom DAG)** (`custom_dag`)
   - `Solution Proposer` → `Technical Critique Agent` → branches on `REVISION_NEEDED` (`Refiner & Hardener`) or `APPROVED` (`Release Sign-Off`)

### Visual Workflow Templates (`Orchestration → Workflows`)
1. **KB-Grounded Critique & Refinement Loop**
   - `Start Trigger` → `Knowledge Retriever` (wired to `fake-embedder` + `fake-reranker`) → `Solution Proposer` → `Technical Critique Agent` → `If-Else Gate` (`REVISION_NEEDED` loops back to Proposer up to 3 iterations; `else` routes to `Release Sign-Off`).
2. **Software Delivery → Editorial Sign-Off (Team Chain)**
   - Cross-team composition where `ApexSoft Engineering (Software Company)` feeds its output into `Editorial & Critique Studio (Sequential)`.

---

## Visual Workflow Integrity & Safeguards

- **Port Validation (`isValidConnection`)**: Prevents invalid bindings (e.g., wiring an `embedder` or `reranker` into an Agent's LLM Model port, or wiring multiple `Memory Store` nodes to a single Agent).
- **Atomic Edge Sync (`/api/canvas/sync-binding`)**: Structural wiring/unwiring on the canvas updates SQLite (`agents`, `agents_tools`, `agents_memory_configs`, `models`, `teams`, `teams_agents`) transactionally.
- **Starting Agent Protection**: Deleting an `Agent → Team` membership edge for the team's `entry_agent` opens a **Reassign Starting Agent** prompt before completing removal.
- **Unconfigured Model Detection**: Unbinding a Model from an Agent sets `agents.model = NULL` and marks the Agent node **Unconfigured: needs LLM model**, caught automatically by pre-flight graph validation (`/api/workflows/:id/validate`).

---

## Extending Tools & Skills

- **Custom Tools**: Drop a `.ts` / `.js` / `.mjs` module exporting a default `BaseTool` subclass into `data/tools/`. The `chokidar` watcher automatically validates its Zod schema and registers it in the `tools` table.
- **Custom Skills**: Create `data/skills/<slug>/SKILL.md` with YAML frontmatter (`name`, `description`) plus optional `scripts/` and `references/` subfolders, or upload a `.md`/`.zip` package in the **Skills** UI.

---

## Security Controls

- **API Key Protection**: Provider secrets are persisted server-side and masked (`xxxx••••yyyy`) in API responses. Sensitive keys (`api_key`, `token`, `password`, `authorization`) are redacted in terminal logs.
- **Workspace Containment**: `read_file`, `list`, `update_file`, `find_in_file`, `replace_in_file`, `bash`, skill extraction, and file uploads enforce path containment inside configured workspace/data roots.
- **SSRF Guard**: `fetch_url` and URL imports reject non-HTTP(S) schemes and private/loopback/link-local IP ranges.
- **Restricted Knowledge SQL**: `knowledge_sql` restricts queries strictly to `categories`, `tags`, `articles`, and `articles_tags`, automatically triggering user approval on writes (`INSERT`, `UPDATE`, `DELETE`).
- **Subagent Least Privilege**: `create_subagent` verifies that every tool granted to a child subagent is a strict subset of the creating agent's tools.
