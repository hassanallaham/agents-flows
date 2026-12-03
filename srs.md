# Software Requirements Specification (SRS): `agents-flows`

**Version:** 1.0 (Implementation-Ready)  
**App Name:** `agents-flows`  
**Architecture:** React SPA + Node.js / Express REST & SSE Backend + SQLite (`better-sqlite3` + `knex` + `sqlite-vec`)

---

## 1. Introduction & Scope

### 1.1 Purpose
`agents-flows` is a modular, extensible, local-first web application for creating, configuring, orchestrating, and conversing with **teams of AI agents** across multiple workflow patterns. Users manage LLM providers, models, agents, contacts, tools, skills, MCP servers, teams, sessions, agent memories, and a structured Knowledge Base through a clean dashboard UI.

### 1.2 Version 1 Scope (This Specification)
- Full CRUD management (`LIST` with search/filters, `CREATE`, `UPDATE`, `DELETE`) for Providers, Models, Agents, Teams, Tools, Skills, MCPs, Sessions, Agent Memories, Knowledge Base (Categories, Tags, Articles, Media Uploads), and Global Settings.
- Real-time multi-agent session execution over **Server-Sent Events (SSE)** with reasoning/token streaming, tool call inspection, and **human-in-the-loop tool approval** with optional injected user notes.
- Four team workflow engines: `orchestrator`, `sequential`, `router`, and `custom_dag`.
- Filesystem-watched `BaseTool` registry + pre-made tools + `SKILL.md` progressive-disclosure skill bundles + local (`stdio`) and remote (`streamable_http` / `sse`) MCP integration.
- Built-in **Scriptable Fake LLM Provider** and comprehensive automated test suite under `tests/`.

### 1.3 Version 2 Scope (Explicitly Deferred, Schema-Ready in v1)
- **Agentic Hybrid RAG** over Knowledge Base `articles` and `media_uploads`:
  - Uploaded PDF/Markdown/HTML document parsing and text chunking.
  - Vector embeddings via `sqlite-vec` + lexical BM25/FTS5 search + configurable `embedder` and `reranker` models.
  - Automatic re-indexing when the active embedding model changes.
  - Agentic RAG retrieval tools.

---

## 2. Technology Stack & Directory Structure

### 2.1 Core Dependencies (Latest Stable Versions)
- **Runtime / Backend:** Node.js, `express`, `knex`, `better-sqlite3`, `sqlite-vec`, `dotenv`, `zod`, `handlebars`, `chokidar` (reliable cross-platform file watching), `@modelcontextprotocol/sdk` (MCP client), `cheerio` / `@mozilla/readability` + `linkedom` + `turndown` (HTML-to-Markdown extraction for `fetch_url`), `mathjs` (safe arithmetic evaluation for `calculate`).
- **Frontend:** `react`, `react-dom`, `vite`, `@tailwindcss/vite`, `tailwindcss`, `lucide-react`, `motion` (subtle UI transitions).
- **Dev & Testing:** `typescript`, `tsx`, `vitest`, `supertest`, `@types/express`, `@types/better-sqlite3`, `@types/node`, `@types/supertest`.

### 2.2 Modular Project Layout
```text
/
├── data/
│   ├── app.sqlite                  # SQLite database file (configurable via env)
│   ├── skills/                     # Local SKILL.md bundles (<slug>/SKILL.md + scripts/)
│   └── uploads/                    # Uploaded media files (v1 metadata, v2 RAG ingestion)
├── src/
│   ├── client/                     # React SPA
│   │   ├── components/             # Sidebar, DataTable, FormFields, ChatStream, DagEditor, etc.
│   │   ├── context/                # ThemeContext (dark/light), ToastContext
│   │   ├── hooks/                  # useSseRun, useApiList, etc.
│   │   ├── pages/                  # LIST / CREATE / UPDATE views per resource + SessionChat + Settings
│   │   ├── App.tsx
│   │   └── main.tsx
│   └── server/
│       ├── config/                 # env.ts, constants.ts
│       ├── db/
│       │   ├── knex.ts             # Knex + better-sqlite3 init (PRAGMA foreign_keys = ON, WAL mode)
│       │   ├── migrations/         # Schema tables, indexes, SQLite triggers
│       │   └── seeds/              # Providers, memories_agent, default settings
│       ├── providers/              # BaseLlmAdapter + openai, anthropic, google, ollama, fake
│       ├── engine/                 # WorkflowRunner (orchestrator/sequential/router/custom_dag),
│       │                           # AgentRunner, ContextBuilder, PromptRenderer (Handlebars), SseBroker
│       ├── tools/
│       │   ├── BaseTool.ts         # BaseTool abstract class & Zod contract
│       │   ├── registry.ts         # Chokidar directory watcher + DB sync + 6-step executor
│       │   └── builtin/            # All pre-made tool files (*.ts)
│       ├── skills/                 # Skill loader, folder watcher, frontmatter parser, archive/URL importer
│       ├── mcps/                   # McpManager (lazy pooled stdio / streamable_http / sse clients)
│       ├── services/               # Search providers (Brave, Tavily, Serper, SearXNG, DuckDuckGo),
│       │                           # Fetch/Markdown extractor, KB SQL authorizer
│       └── routes/                 # Express modular routers (/api/*)
├── tests/                          # All unit, DB/trigger, API, and workflow integration tests
├── server.ts                       # Express + Vite middleware entry point (port 3000)
├── srs.md
├── package.json
└── .env.example
```

---

## 3. Database Schema Specification (SQLite)

All SQLite connections **must** enable:
- `PRAGMA foreign_keys = ON;`
- `PRAGMA journal_mode = WAL;`

### 3.1 `providers`
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `name` | `TEXT NOT NULL UNIQUE` | e.g., `"OpenAI"`, `"Ollama"` |
| `description` | `TEXT DEFAULT NULL` | |
| `base_url` | `TEXT NOT NULL` | API base URL |
| `api_key` | `TEXT DEFAULT NULL` | Stored unencrypted per spec; nullable for local providers |
| `compatible_with` | `TEXT NOT NULL CHECK (compatible_with IN ('openai','anthropic','google','ollama','fake'))` | Protocol adapter |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| `updated_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |

**Pre-seeded Providers:**
1. `OpenAI` (`https://api.openai.com/v1`, `compatible_with: 'openai'`)
2. `Anthropic` (`https://api.anthropic.com/v1`, `compatible_with: 'anthropic'`)
3. `Google` (`https://generativelanguage.googleapis.com/v1beta`, `compatible_with: 'google'`)
4. `llama.cpp` (`http://localhost:8080/v1`, `compatible_with: 'openai'`)
5. `LM Studio` (`http://localhost:1234/v1`, `compatible_with: 'openai'`)
6. `Ollama` (`http://localhost:11434`, `compatible_with: 'ollama'`)
7. `Fake LLM` (`fake://localhost`, `compatible_with: 'fake'`) — seeded when `NODE_ENV !== 'production'` (or togglable in dev/test).

### 3.2 `models`
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `provider` | `INTEGER NOT NULL REFERENCES providers(id) ON UPDATE CASCADE ON DELETE CASCADE` | Indexed |
| `type` | `TEXT NOT NULL CHECK (type IN ('llm','embedder','reranker'))` | |
| `name` | `TEXT NOT NULL` | Indexed; provider model ID |
| `context_size` | `INTEGER NOT NULL DEFAULT 8192 CHECK (context_size > 0)` | |
| `is_reasoner` | `BOOLEAN NOT NULL DEFAULT 1` | |
| `has_vision_capability` | `BOOLEAN NOT NULL DEFAULT 0` | |
| `trained_tool_calling` | `BOOLEAN NOT NULL DEFAULT 1` | |
| `description` | `TEXT DEFAULT NULL` | |
| **Constraint** | `UNIQUE (provider, name)` | Composite uniqueness |

### 3.3 `agents`
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `name` | `TEXT NOT NULL UNIQUE` | |
| `description` | `TEXT NOT NULL` | Shared with other agents for delegation/routing |
| `system_prompt` | `TEXT NOT NULL DEFAULT ''` | Handlebars template rendered at runtime |
| `model` | `INTEGER DEFAULT NULL REFERENCES models(id) ON UPDATE CASCADE ON DELETE RESTRICT` | Indexed; nullable only until configured; blocked from running if `NULL` |
| `temperature` | `REAL NOT NULL DEFAULT 0.5` | |
| `max_tokens` | `INTEGER DEFAULT NULL` | Sent only when non-null; clamped/omitted if invalid |
| `top_p` | `REAL DEFAULT NULL` | |
| `top_k` | `INTEGER DEFAULT NULL` | |
| `min_p` | `REAL DEFAULT NULL` | |
| `repeat_penalty` | `REAL DEFAULT NULL` | |
| `presence_penalty` | `REAL DEFAULT NULL` | |
| `output_type` | `TEXT NOT NULL DEFAULT 'text' CHECK (output_type IN ('text','json'))` | |
| `output_schema` | `TEXT DEFAULT NULL` | JSON Schema string; required when `output_type = 'json'` |
| `is_system` | `BOOLEAN NOT NULL DEFAULT 0` | `1` for `memories_agent` (cannot be deleted) |
| `is_subagent` | `BOOLEAN NOT NULL DEFAULT 0` | `1` if created dynamically via `create_subagent` |
| `created_by_agent` | `INTEGER DEFAULT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE SET NULL` | Creator ID if subagent |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| `updated_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |

**Required SQLite Triggers on `agents`:**
- `trg_agents_model_is_llm_insert` (`BEFORE INSERT WHEN NEW.model IS NOT NULL`) & `trg_agents_model_is_llm_update` (`BEFORE UPDATE OF model WHEN NEW.model IS NOT NULL`):
  Abort with `RAISE(ABORT, 'Agent model must have type = llm')` if `(SELECT type FROM models WHERE id = NEW.model) != 'llm'`.
- `trg_agents_prevent_system_delete` (`BEFORE DELETE WHEN OLD.is_system = 1`):
  Abort with `RAISE(ABORT, 'System agents cannot be deleted')`.

**Pre-seeded Agent:**
- `memories_agent` (`is_system = 1`, `model = NULL` or bound to `fake-llm` in test/dev; automatically resolves fallback to the first configured `llm` model if unassigned, or alerts user to assign a model). Assigned ONLY the 4 memory tools (`add_memory`, `search_memories`, `update_memory`, `delete_memory`).

### 3.4 `agent_contacts`
| Column | Type & Constraints | Notes |
|---|---|---|
| `agent` | `INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE` | Indexed |
| `contact` | `INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE` | Indexed |
| **Constraints** | `PRIMARY KEY (agent, contact)`, `CHECK (agent <> contact)` | Directed contact (`agent → contact`) |

### 3.5 `agents_memories`
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `agent` | `INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE` | Indexed (owner agent) |
| `category` | `TEXT DEFAULT NULL` | Indexed |
| `tags` | `TEXT NOT NULL DEFAULT '[]'` | JSON array of lowercase strings |
| `memory` | `TEXT NOT NULL` | |
| `memory_hash` | `TEXT NOT NULL` | SHA-256 of normalized trimmed `memory` |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| `updated_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| **Constraint** | `UNIQUE (agent, memory_hash)` | Prevents duplicate memory text per agent |

### 3.6 `teams`
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `name` | `TEXT NOT NULL UNIQUE` | |
| `description` | `TEXT DEFAULT NULL` | |
| `workflow_type` | `TEXT NOT NULL DEFAULT 'orchestrator' CHECK (workflow_type IN ('orchestrator','sequential','router','custom_dag'))` | |
| `entry_agent` | `INTEGER DEFAULT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE RESTRICT` | Required for `orchestrator`, `router`, and `custom_dag` root |
| `workflow_config` | `TEXT DEFAULT NULL` | JSON configuration for `custom_dag` nodes & conditional edges |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| `updated_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |

### 3.7 `teams_agents`
| Column | Type & Constraints | Notes |
|---|---|---|
| `team` | `INTEGER NOT NULL REFERENCES teams(id) ON UPDATE CASCADE ON DELETE CASCADE` | Indexed |
| `agent` | `INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE RESTRICT` | Indexed |
| `position` | `INTEGER NOT NULL DEFAULT 0` | Execution order for `sequential` workflow |
| **Constraint** | `PRIMARY KEY (team, agent)` | |

**Membership Rule:** Whenever `teams.entry_agent` is set or updated, the backend ensures `(team, entry_agent)` exists in `teams_agents` inside the same transaction, and rejects removing an agent from `teams_agents` while it is the team's `entry_agent`.

### 3.8 `sessions`
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `title` | `TEXT NOT NULL` | Indexed |
| `description` | `TEXT DEFAULT NULL` | |
| `team` | `INTEGER NOT NULL REFERENCES teams(id) ON UPDATE CASCADE ON DELETE RESTRICT` | Indexed |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| `updated_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |

### 3.9 `messages`
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `session` | `INTEGER NOT NULL REFERENCES sessions(id) ON UPDATE CASCADE ON DELETE CASCADE` | Indexed |
| `invocation_id` | `TEXT DEFAULT NULL` | Indexed; isolates each agent run / delegation thread for LLM context reconstruction |
| `parent_message_id` | `INTEGER DEFAULT NULL REFERENCES messages(id) ON UPDATE CASCADE ON DELETE SET NULL` | Links delegated sub-runs to the originating tool-call message |
| `agent_id` | `INTEGER DEFAULT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE SET NULL` | Indexed; stable FK even if agent is renamed |
| `role` | `TEXT NOT NULL CHECK (role IN ('user','assistant','tool'))` | |
| `name` | `TEXT NOT NULL` | Agent name, tool name, or `'user'` |
| `called_by` | `TEXT DEFAULT NULL` | Agent name that invoked the tool/delegation when `role = 'tool'` or sub-run |
| `content` | `TEXT DEFAULT NULL` | Message body or tool result text |
| `reasoning` | `TEXT DEFAULT NULL` | Reasoning/thinking trace for `is_reasoner` models |
| `tool_calls` | `TEXT DEFAULT NULL` | JSON array `[{ id, name, arguments }]` when assistant invokes tools |
| `tool_call_id` | `TEXT DEFAULT NULL` | Matches `tool_calls[].id` when `role = 'tool'` |
| `status` | `TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('streaming','pending_approval','approved','rejected','completed','error'))` | Persists approval gates across page reloads |
| `approval_note` | `TEXT DEFAULT NULL` | Optional user note injected into tool response |
| `prompt_tokens` | `INTEGER DEFAULT NULL` | |
| `completion_tokens` | `INTEGER DEFAULT NULL` | |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |

### 3.10 `tools` & `agents_tools`
**`tools`:**
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `name` | `TEXT NOT NULL UNIQUE` | Matches `BaseTool.name` |
| `description` | `TEXT NOT NULL DEFAULT ''` | Matches `BaseTool.description` |
| `inputs_schema_json` | `TEXT NOT NULL DEFAULT '{}'` | JSON Schema converted from Zod for UI display |
| `require_approval` | `BOOLEAN NOT NULL DEFAULT 0` | Synced from `BaseTool.requireApproval` on discovery; user-overridable in UI |
| `is_enabled` | `BOOLEAN NOT NULL DEFAULT 1` | |
| `source_path` | `TEXT NOT NULL` | Relative file path inside tools folder |

**`agents_tools`:**
| Column | Type & Constraints |
|---|---|
| `agent` | `INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE` |
| `tool` | `INTEGER NOT NULL REFERENCES tools(id) ON UPDATE CASCADE ON DELETE CASCADE` |
| **Constraint** | `PRIMARY KEY (agent, tool)` |

### 3.11 `skills` & `agents_skills`
**`skills`:**
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `name` | `TEXT NOT NULL UNIQUE` | Display & activation name |
| `slug` | `TEXT NOT NULL UNIQUE` | Folder name in `data/skills/<slug>` |
| `description` | `TEXT NOT NULL` | Injected at Tier 1 into system prompt |
| `instructions` | `TEXT NOT NULL` | Markdown body of `SKILL.md` |
| `folder_path` | `TEXT DEFAULT NULL` | Path to bundle directory if disk-backed |
| `source_url` | `TEXT DEFAULT NULL` | Origin URL if imported from web/Git |
| `has_scripts` | `BOOLEAN NOT NULL DEFAULT 0` | `1` if `scripts/` contains executable files |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| `updated_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |

**`agents_skills`:**
| Column | Type & Constraints |
|---|---|
| `agent` | `INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE` |
| `skill` | `INTEGER NOT NULL REFERENCES skills(id) ON UPDATE CASCADE ON DELETE CASCADE` |
| **Constraint** | `PRIMARY KEY (agent, skill)` |

### 3.12 `mcps` & `agents_mcps`
**`mcps`:**
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `name` | `TEXT NOT NULL UNIQUE` | Used as namespace prefix `mcp__<name>__<tool>` |
| `description` | `TEXT DEFAULT NULL` | |
| `transport` | `TEXT NOT NULL CHECK (transport IN ('stdio','streamable_http','sse'))` | |
| `command` | `TEXT DEFAULT NULL` | Required when `transport = 'stdio'` |
| `args` | `TEXT NOT NULL DEFAULT '[]'` | JSON array string |
| `env` | `TEXT NOT NULL DEFAULT '{}'` | JSON object string |
| `url` | `TEXT DEFAULT NULL` | Required when `transport IN ('streamable_http','sse')` |
| `headers` | `TEXT NOT NULL DEFAULT '{}'` | JSON object string |
| `is_enabled` | `BOOLEAN NOT NULL DEFAULT 1` | |
| `require_approval` | `BOOLEAN NOT NULL DEFAULT 0` | Default approval policy for this MCP's tools |
| `cached_tools` | `TEXT NOT NULL DEFAULT '[]'` | JSON snapshot `[{ name, description, inputSchema }]` |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| `updated_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |

**`agents_mcps`:**
| Column | Type & Constraints | Notes |
|---|---|---|
| `agent` | `INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE` | |
| `mcp` | `INTEGER NOT NULL REFERENCES mcps(id) ON UPDATE CASCADE ON DELETE CASCADE` | |
| `allowed_tools` | `TEXT DEFAULT NULL` | JSON array of allowed tool names; `NULL` = all tools from this MCP |
| **Constraint** | `PRIMARY KEY (agent, mcp)` | |

### 3.13 Knowledge Base Tables (`categories`, `tags`, `articles`, `articles_tags`, `media_uploads`)
**`categories`:**
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `name` | `TEXT NOT NULL` | Case-insensitive uniqueness within parent & branch |
| `description` | `TEXT DEFAULT NULL` | |
| `parent` | `INTEGER DEFAULT NULL REFERENCES categories(id) ON UPDATE CASCADE ON DELETE RESTRICT` | `CHECK (parent <> id)` |

- **Sibling Uniqueness Index:** `CREATE UNIQUE INDEX idx_categories_parent_name ON categories(IFNULL(parent, -1), LOWER(name));`
- **Recursive CTE Triggers (`BEFORE INSERT` & `BEFORE UPDATE`):**
  1. **Cycle Prevention (on UPDATE):** Walk upward from `NEW.parent`; abort if `NEW.id` is encountered in its own ancestor chain.
  2. **Branch Name Uniqueness (on INSERT & UPDATE):** Walk upward from `NEW.parent` (and downward from `NEW.id` on UPDATE); abort if any ancestor or descendant has `LOWER(name) = LOWER(NEW.name)`.

**`tags`:**
- `id` (`INTEGER PRIMARY KEY AUTOINCREMENT`), `name` (`TEXT NOT NULL UNIQUE`), `description` (`TEXT DEFAULT NULL`).

**`articles`:**
- `id` (`INTEGER PRIMARY KEY AUTOINCREMENT`)
- `title` (`TEXT NOT NULL UNIQUE`)
- `content` (`TEXT DEFAULT NULL`) — Markdown text
- `category` (`INTEGER DEFAULT NULL REFERENCES categories(id) ON UPDATE CASCADE ON DELETE RESTRICT`)
- `source_type` (`TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual','markdown','pdf','html'))`)
- `source_uri` (`TEXT DEFAULT NULL`)
- `created_at` (`DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`)
- `updated_at` (`DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`)

**`articles_tags`:**
- `article` (`INTEGER NOT NULL REFERENCES articles(id) ON UPDATE CASCADE ON DELETE CASCADE`)
- `tag` (`INTEGER NOT NULL REFERENCES tags(id) ON UPDATE CASCADE ON DELETE CASCADE`)
- `PRIMARY KEY (article, tag)`

**`media_uploads` (v1 upload metadata, v2 RAG source):**
- `id` (`INTEGER PRIMARY KEY AUTOINCREMENT`), `filename` (`TEXT NOT NULL`), `mime_type` (`TEXT NOT NULL`), `storage_path` (`TEXT NOT NULL`), `size_bytes` (`INTEGER NOT NULL`), `article_id` (`INTEGER DEFAULT NULL REFERENCES articles(id) ON UPDATE CASCADE ON DELETE SET NULL`), `created_at` (`DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`).

### 3.14 `settings`
| Column | Type & Constraints | Notes |
|---|---|---|
| `key` | `TEXT PRIMARY KEY` | e.g., `search_provider`, `engine_limits`, `workspace_root`, `ui_preferences` |
| `value` | `TEXT NOT NULL` | JSON-encoded value |
| `updated_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |

---

## 4. LLM Provider & Model Adapter Layer

### 4.1 Unified `BaseLlmAdapter` Interface
All adapters implement:
- `listModels(provider): Promise<DiscoveredModel[]>`
- `streamChat(request: ChatRequest, signal: AbortSignal): AsyncIterable<LlmStreamEvent>`
  - Emits: `reasoning_delta`, `content_delta`, `tool_call_delta`, `usage`, `done`.

### 4.2 Provider-Specific Parameter Mapping
When building a request from an `agents` row + `models` row:
- **`openai` (OpenAI, llama.cpp, LM Studio):** Sends `temperature`, `max_tokens` (only if non-null), `top_p`, `presence_penalty`; omits `top_k`, `min_p`, `repeat_penalty`. If `agent.output_type === 'json'` and `output_schema` is provided, sets `response_format` (`json_schema` or `json_object`). If `model.trained_tool_calling === false`, tools are omitted from the API payload.
- **`anthropic`:** Sends `system` separately, `max_tokens` (falls back to `4096` if `agent.max_tokens` is null since Anthropic requires `max_tokens`), sends `temperature` OR `top_p` (preferring `temperature` when both are set to avoid Anthropic API rejection), `top_k` if non-null. Maps `is_reasoner` thinking blocks to `reasoning_delta`.
- **`google`:** Uses Gemini REST/SDK mapping (`systemInstruction`, `generationConfig`: `temperature`, `topP`, `topK`, `maxOutputTokens`, `responseMimeType: 'application/json'` + `responseSchema` when `output_type = 'json'`).
- **`ollama` (Native `/api/chat`, `/api/tags`, `/api/show`):** Supports all local sampling options (`temperature`, `top_p`, `top_k`, `min_p`, `repeat_penalty`, `presence_penalty`, `num_predict: max_tokens`, `num_ctx: model.context_size`) and `think` / reasoning tokens.
- **`fake`:** Deterministic/scriptable in-process provider for development and automated `tests/`.

### 4.3 Model Fetching (`POST /api/providers/:id/fetch-models`)
1. Queries the provider's model listing endpoint (`GET /models` for OpenAI-compatible, `/v1/models` for Anthropic, `/models?key=...` for Google, `/api/tags` + `/api/show` for Ollama).
2. Returns a **selectable preview array** pre-filled with detected/default capabilities (`type`, `context_size`, `is_reasoner`, `has_vision_capability`, `trained_tool_calling`).
3. User confirms selected models via `POST /api/providers/:id/import-models`, which **inserts new models** and **preserves user-edited capability fields** on existing `(provider, name)` rows.

---

## 5. Multi-Agent & Workflow Execution Engine

### 5.1 Handlebars System Prompt Rendering
Each agent's `system_prompt` is compiled via Handlebars with safe helper utilities (`json`, `eq`, `join`) and the following runtime context:
```ts
{
  date: string, // ISO timestamp
  agent: { id, name, description },
  team: { id, name, description, workflow_type },
  contacts: Array<{ name: string, description: string }>, // Active team contacts only
  skills: Array<{ name: string, description: string, has_scripts: boolean }>, // Tier 1 only
  tools: Array<{ name: string, description: string }>,
  outputSchema: string | null
}
```
If `agent.output_type === 'json'` and `output_schema` is set, the engine also validates final JSON output against `output_schema` (with a clear validation error or structured formatting instruction).

### 5.2 Team Workflow Modes
When a user sends a prompt to a `session`:
1. **`orchestrator`:** Invokes `team.entry_agent`. The entry agent completes the request directly or coordinates team members via `delegate_to` / `message_to`.
2. **`sequential`:** Executes `teams_agents` ordered by `position ASC`. Agent 1 receives the user message; each subsequent agent receives the user message + previous agent's final output as structured input; the final agent's output closes the run.
3. **`router`:** Invokes `team.entry_agent` with instructions/tool (`route_to(agent, rationale)`) to classify and transfer execution directly to one specialist team member, whose response is returned as the final answer.
4. **`custom_dag`:** Executes a directed graph defined in `teams.workflow_config` (`{ nodes: [{ id, agentId }], edges: [{ from, to, condition? }] }`), starting from `entry_agent`. Supports sequential edges and simple expression/LLM-evaluated branch conditions (`condition` string or `"default"`), bounded by max graph hops.

### 5.3 Context Isolation (`invocation_id`) & Safety Guards
- Every agent execution starts with a unique `invocation_id` (UUID).
- **UI Timeline** queries all `messages` for `session` ordered chronologically (`id ASC`), displaying nested caller badges (`called_by`) and agent handoffs.
- **LLM Context Builder** reconstructs messages for an agent using **only** the relevant top-level conversation turns (`invocation_id` matching the root conversation) for root runs, or the isolated `invocation_id` messages for delegated/subagent runs—guaranteeing strict `assistant(tool_calls) → tool(tool_call_id)` validity.
- **Configurable Guards (from `settings.engine_limits`):**
  - `max_tool_steps` (default `25` per agent invocation)
  - `max_delegation_depth` (default `5` nested `delegate_to` / `message_to` / `remind_me` calls)
  - `tool_timeout_ms` (default `30000`)
  - Cancellation via `AbortController` when the user triggers **Stop Generation**.

### 5.4 Memory Scoping & `memories_agent`
- When any agent calls `remind_me({ request })`, the engine invokes `memories_agent` with `executionContext.memoryOwnerId = callerAgent.id`.
- When `memories_agent` executes `add_memory`, `search_memories`, `update_memory`, or `delete_memory`, those tools read/write `agents_memories` scoped strictly to `executionContext.memoryOwnerId` (or `callerAgent.id` if a regular agent holds the tool directly).
- If `memories_agent.model` is `NULL`, the engine falls back to the first available `llm` model (or `fake` in dev/test), or returns a clear configuration error if zero LLM models exist.

---

## 6. Tooling System & Pre-Made Tools

### 6.1 `BaseTool` Contract & Directory Sync
Every file in `src/server/tools/builtin/` (and user-added `.ts`/`.js` tool files in the configured tools directory) exports a default instance extending `BaseTool`:
```ts
export abstract class BaseTool<TInput extends z.ZodTypeAny = z.ZodTypeAny> {
  abstract readonly name: string;
  abstract readonly description: string;
  abstract readonly inputsSchema: TInput;
  abstract readonly requireApproval: boolean;
  abstract execute(input: z.infer<TInput>, ctx: ToolContext): Promise<ToolResult>;
}
```
- **Sync Policy:** At server startup and on file add/change/unlink via `chokidar`, the registry validates each tool and upserts `tools` (`name`, `description`, `inputs_schema_json`, `source_path`). On initial insert, `require_approval` is seeded from `BaseTool.requireApproval`; subsequent UI edits to `require_approval` and `is_enabled` are preserved.

### 6.2 6-Step Tool Execution Pipeline (Sequential per Turn)
When an LLM emits one or more `tool_calls`, they are processed **sequentially in order**:
1. **Authorization Check:** Verify the tool is registered, `is_enabled = 1`, and assigned to the current agent (`agents_tools`, `agents_mcps` with `allowed_tools`, or auto-granted `use_skill`/`run_skill_script` when agent has skills). If not, return a `tool` message instructing the agent not to invent tools and listing its exact available tools.
2. **Schema Validation:** Validate arguments with `tool.inputsSchema.safeParse(args)`. On failure, return a `tool` message detailing validation errors and expected schema.
3. **Input Parsing:** Use parsed/typed Zod output.
4. **Human-in-the-Loop Approval Gate:** If `require_approval = true` (from `tools` or `mcps`):
   - Persist the pending `tool` message with `status = 'pending_approval'`.
   - Emit SSE `approval_required` event and pause the invocation (`Promise` awaiting user decision or abort).
   - User submits `{ approved: boolean, note?: string }` via REST.
   - If **rejected**: persist `status = 'rejected'`, `approval_note = note`, and return `"Tool execution rejected by user." + (note ? " User note: " + note : "")` as the `tool` message so the LLM history stays valid.
   - If **approved**: persist `status = 'approved'`, `approval_note = note`, and proceed to Step 5.
5. **Execution:** Run `tool.execute(parsedInput, ctx)` (or MCP client call) with `tool_timeout_ms` timeout protection.
6. **Result Return:** Persist `status = 'completed'` (or `'error'`), emit SSE `tool_result`, and append `tool` message (appending `"\n[User note: " + note + "]"` if an approval note was provided) to the agent's context.

### 6.3 Pre-Made Tools Catalog

| Tool Name | Key Zod Inputs | Default `requireApproval` | Behavior & Constraints |
|---|---|---|---|
| `delegate_to` | `{ agent: string, task: string, context?: string }` | `false` | Synchronous sub-invocation of `agent`. Must be in caller's `agent_contacts` AND current `team` (unless subagent). Respects `max_delegation_depth`. |
| `message_to` | `{ agent: string, text: string }` | `false` | Synchronous message/question exchange with `agent` in caller's `agent_contacts` & current `team`; returns `agent`'s reply as tool result. |
| `create_subagent` | `{ name: string, description: string, system_prompt: string, tools?: string[], model?: string }` | `true` | Creates `is_subagent = 1` agent inheriting caller's `model` (unless overridden), `tools` restricted to a **subset of caller's tools**, auto-linked to caller's `agent_contacts` and active `team`. |
| `bash` | `{ command: string, cwd?: string }` | `true` | Executes shell command within `workspace_root` with timeout & output size cap. |
| `read_file` | `{ filePath: string, startLine?: number, endLine?: number }` | `false` | Reads full or line-sliced file inside `workspace_root` (path-traversal guarded). |
| `list` | `{ directoryPath: string }` | `false` | Lists files and folders inside `workspace_root`. |
| `update_file` | `{ filePath: string, text: string, startLine?: number, endLine?: number }` | `true` | Replaces entire file or `[startLine, endLine]` slice inside `workspace_root`. |
| `find_in_file` | `{ filePath: string, query: string }` | `false` | Searches file for `query` and returns matching line numbers + lines. |
| `replace_in_file` | `{ filePath: string, old: string, new: string }` | `true` | Finds and replaces `old` with `new` inside `workspace_root`. |
| `fetch_url` | `{ url: string }` | `false` | Fetches HTTP(S) URL (blocks private/loopback SSRF IPs unless configured), extracts readable content via Readability + Turndown as Markdown. |
| `search_web` | `{ query: string, maxResults?: number }` | `false` | Queries configured search provider (`brave`, `tavily`, `serper`, `searxng`, or `duckduckgo` fallback) from `settings`. |
| `add_memory` | `{ memo: string, category?: string, tags?: string[] }` | `false` | Inserts into `agents_memories` for `memoryOwnerId` (computes `memory_hash`). |
| `search_memories` | `{ query?: string, category?: string, tag?: string }` | `false` | Searches `agents_memories` scoped to `memoryOwnerId`. |
| `update_memory` | `{ id: number, memo?: string, category?: string, tags?: string[] }` | `false` | Updates memory owned by `memoryOwnerId`. |
| `delete_memory` | `{ id: number }` | `false` | Deletes memory owned by `memoryOwnerId`. |
| `remind_me` | `{ request: string }` | `false` | Delegates memory query/save/update/delete request to system `memories_agent` passing `memoryOwnerId = callerAgent.id`. |
| `calculate` | `{ expression: string }` | `false` | Evaluates arithmetic expressions safely via `mathjs` (no `eval`). |
| `knowledge_sql` | `{ sql: string }` | `false` (reads) / `true` (writes) | Runs SQL **strictly** against `categories`, `tags`, `articles`, `articles_tags` using SQLite `setAuthorizer` + AST/statement guard (blocks `PRAGMA`, `ATTACH`, DDL, and all non-KB tables; pauses for approval on `INSERT`/`UPDATE`/`DELETE`). |
| `use_skill` | `{ name: string }` | `false` | Auto-available when agent has skills; returns full `SKILL.md` instructions + list of `scripts/` and `references/`. |
| `run_skill_script` | `{ skill: string, script: string, args?: string[] }` | `true` | Executes a script file strictly inside `data/skills/<slug>/scripts/`. |

---

## 7. Skills & MCP Architecture

### 7.1 Skills (`SKILL.md` Bundles)
- **Format:** Each skill folder in `data/skills/<slug>/` contains `SKILL.md` with YAML frontmatter (`name`, `description`) + Markdown instructions, plus optional `scripts/` and `references/` directories.
- **Ingestion:**
  1. Disk watcher syncs `data/skills/` automatically.
  2. UI **Create / Update** lets users author skills in Markdown, upload a `.md` or `.zip` bundle, or import a `SKILL.md` directly from a URL (`source_url`).
- **Progressive Disclosure:** Only Tier-1 (`name`, `description`) is rendered in `{{skills}}` inside the system prompt. Tier-2 (`instructions` + file list) loads on demand via `use_skill`; Tier-3 executes scripts via `run_skill_script`.

### 7.2 MCPs (`@modelcontextprotocol/sdk`)
- **Transports Supported:**
  - Local: `stdio` (`command`, `args`, `env`)
  - Remote: `streamable_http` and `sse` (`url`, `headers`)
- **Lifecycle (`McpManager`):**
  - Lazy connection pooling: connects on first tool call or when user clicks **Test & Sync Tools** (`POST /api/mcps/:id/sync`), caches discovered tools into `mcps.cached_tools`, closes idle clients after configurable inactivity timeout, auto-reconnects on dropped transport, and drains all child processes on server exit.
- **Namespacing & Filtering:**
  - Exposed to LLMs as `mcp__<mcp_name>__<tool_name>`.
  - `agents_mcps.allowed_tools` restricts which tools from that MCP the agent receives (`NULL` = all).

---

## 8. Knowledge Base & v1 → v2 Media Readiness

- **CRUD & Hierarchy:** Full UI & API management for `categories` (tree view + cycle/branch-name guards), `tags`, and `articles` (Markdown editor + preview, category selector, multi-tag picker).
- **v1 Import Helpers:**
  - Upload `.md` files (saved in `data/uploads/`, recorded in `media_uploads`, parsed into `articles` with `source_type = 'markdown'`).
  - Import from URL (fetched via Readability + Turndown, saved as `articles` with `source_type = 'html'`, `source_uri = url`).
- **v2 Extension Hook:** `articles.id` and `media_uploads.id` serve as stable foreign keys for future `kb_chunks` + `sqlite-vec` virtual tables (`vec_kb_chunks`) without breaking v1 schemas.

---

## 9. API Endpoints Specification (`/api/*`)

All endpoints validate request bodies with **Zod** and return structured JSON `{ data }` or `{ error, details }`.

- **Providers:** `GET /api/providers`, `POST /api/providers`, `GET /api/providers/:id`, `PATCH /api/providers/:id`, `DELETE /api/providers/:id`, `POST /api/providers/:id/fetch-models`, `POST /api/providers/:id/import-models`
- **Models:** `GET /api/models` (supports `?provider=&type=&search=`), `POST /api/models`, `GET /api/models/:id`, `PATCH /api/models/:id`, `DELETE /api/models/:id`
- **Agents:** `GET /api/agents` (filterable by `search`, `is_subagent`, `model`), `POST /api/agents`, `GET /api/agents/:id`, `PATCH /api/agents/:id`, `DELETE /api/agents/:id`, `POST /api/agents/preview-prompt` (renders Handlebars template with mock/real agent context)
- **Tools:** `GET /api/tools`, `GET /api/tools/:id`, `PATCH /api/tools/:id` (toggle `require_approval` / `is_enabled`), `POST /api/tools/resync`
- **Skills:** `GET /api/skills`, `POST /api/skills`, `POST /api/skills/import-url`, `POST /api/skills/upload`, `GET /api/skills/:id`, `PATCH /api/skills/:id`, `DELETE /api/skills/:id`
- **MCPs:** `GET /api/mcps`, `POST /api/mcps`, `GET /api/mcps/:id`, `PATCH /api/mcps/:id`, `DELETE /api/mcps/:id`, `POST /api/mcps/:id/sync`
- **Teams:** `GET /api/teams`, `POST /api/teams`, `GET /api/teams/:id`, `PATCH /api/teams/:id`, `DELETE /api/teams/:id`
- **Sessions & Streaming Execution:**
  - `GET /api/sessions`, `POST /api/sessions`, `GET /api/sessions/:id` (includes messages), `PATCH /api/sessions/:id`, `DELETE /api/sessions/:id`
  - `POST /api/sessions/:id/runs` (starts execution with `{ prompt }` and streams **SSE** events)
  - `GET /api/sessions/:id/events` (re-attach to active run SSE stream)
  - `POST /api/sessions/:id/messages/:messageId/approve` (`{ approved: boolean, note?: string }`)
  - `POST /api/sessions/:id/stop` (aborts active run via `AbortController`)
- **Memories:** `GET /api/memories` (`?agent=&category=&tag=&search=`), `POST /api/memories`, `PATCH /api/memories/:id`, `DELETE /api/memories/:id`
- **Knowledge Base:** CRUD endpoints for `/api/kb/categories` (flat + tree), `/api/kb/tags`, `/api/kb/articles` (search/category/tag filters), `/api/kb/articles/import-url`, `/api/kb/uploads`
- **Settings:** `GET /api/settings`, `PUT /api/settings/:key`

### 9.1 SSE Event Contract
Each SSE frame sends `event: <type>` and `data: <JSON>`:
- `run_started`: `{ sessionId, runId, entryAgent }`
- `agent_handoff`: `{ fromAgent, toAgent, reason, invocationId }`
- `reasoning_delta`: `{ messageId, agentName, delta }`
- `token`: `{ messageId, agentName, delta }`
- `tool_call`: `{ messageId, toolCallId, toolName, arguments, calledBy }`
- `approval_required`: `{ messageId, toolCallId, toolName, arguments, calledBy }`
- `tool_result`: `{ messageId, toolCallId, toolName, status, content, approvalNote }`
- `usage`: `{ messageId, promptTokens, completionTokens }`
- `error`: `{ message, code }`
- `done`: `{ sessionId, status }`

---

## 10. Frontend UI/UX Requirements

### 10.1 Layout & Visual Design
- **Navigation:** Fixed/collapsible **Left Sidebar** grouping sections cleanly:
  - *Workspace:* Sessions (Chat)
  - *Orchestration:* Teams, Agents, Memories
  - *Capabilities:* Tools, Skills, MCPs
  - *Infrastructure:* Providers, Models
  - *Knowledge:* Categories, Tags, Articles
  - *System:* Settings
- **Theming (Dark Default + Light):**
  - **Dark Theme (Default):** True blackish canvas (`#070709` / `#0c0c0f` surfaces, `#18181d` subtle borders, `#eceae4` warm off-white primary text, `#9e9b93` muted text) using **`"Times New Roman", Times, serif`** as the primary UI font (monospace preserved strictly for code blocks, JSON schemas, and tool payloads), comfortable reading line-height, and restrained contrast accents.
  - **Light Theme:** Crisp warm-paper palette (`#faf9f6` / `#ffffff`, `#141414` ink) with theme toggle persisted in `localStorage` + `settings`.

### 10.2 Dedicated CRUD Views (`LIST`, `CREATE`, `UPDATE`)
Every core resource has distinct, dedicated routes/views (not cramped modals for complex forms):
- **`LIST` View:** Search input, resource-specific filters (e.g., provider/type on Models, category/tags on Articles, agent on Memories), sortable clean table/grid, pagination, quick-action buttons.
- **`CREATE` & `UPDATE` Views:** Full-page structured forms with inline Zod validation feedback:
  - **Providers:** includes **Fetch & Select Models** interactive drawer/modal.
  - **Agents:** includes **Live Handlebars Prompt Preview** panel (renders template live with sample/selected team context), parameter controls, contact multi-select, tool/skill/MCP (`allowed_tools`) pickers, and JSON Schema validator when `output_type = 'json'`.
  - **Teams:** workflow selector (`orchestrator`, `sequential`, `router`, `custom_dag`), ordered drag/button member list for `sequential`, and **Custom DAG Editor** (visual node/edge builder with conditional rules) when `workflow_type = 'custom_dag'`.

### 10.3 Real-Time Session Chat View
- **Execution Trace Header / Side Drawer:** Shows the active team workflow mode, currently executing agent, delegation chain (`Planner → Researcher → bash`), and token count.
- **Streaming Message Stream:**
  - Streams assistant tokens live.
  - **Collapsible Reasoning Block** (`is_reasoner` thinking trace).
  - **Tool Call Cards:** Displays arguments, caller agent (`called_by`), execution status badge, and formatted result.
  - **Inline Approval Card:** When `status === 'pending_approval'`, renders **Approve** / **Reject** buttons plus an **optional text input** (`approval_note`) whose value is injected back into the tool message for the calling agent.
  - **Stop Generation** button active while streaming.

---

## 11. Testing Strategy & Fake LLM Provider (`tests/`)

All tests reside exclusively in `/tests/` and execute via **Vitest + Supertest** (`npm test`) using the built-in **Scriptable Fake LLM Provider** (zero external API keys required):

1. **Fake LLM Provider (`src/server/providers/fake.ts`):**
   - Supports simulated async token & reasoning streaming (`reasoning_delta` + `token`).
   - Supports a **deterministic script queue** (in tests) and keyword/echo fallback (in manual local dev): can emit single/multiple `tool_calls`, structured JSON conforming to `output_schema`, or plain text.
2. **Required Test Suites in `tests/`:**
   - `tests/db/schema-triggers.test.ts`: Tests FK cascades/restricts, `agents.model` `type = 'llm'` trigger, `memories_agent` delete protection, `categories` cycle & branch-uniqueness recursive CTE triggers, `agent_contacts` self-check, `articles_tags` PK.
   - `tests/tools/pipeline.test.ts`: Tests directory sync, all 6 tool execution steps (hallucinated tool rejection + tool list reminder, Zod validation error reply, sequential multi-tool turns, `require_approval` pause + approve/reject with injected `approval_note`, `knowledge_sql` table-allowlist security blocking `providers`/`sessions`).
   - `tests/engine/workflows.test.ts`: Tests `orchestrator` (`delegate_to`, `message_to`), `sequential`, `router`, `custom_dag`, `invocation_id` isolation, `max_delegation_depth` / `max_tool_steps` guards, `create_subagent` tool subset restriction, and `remind_me` → `memories_agent` owner scoping.
   - `tests/skills-mcps/integrations.test.ts`: Tests `SKILL.md` progressive disclosure (`use_skill`, `run_skill_script`), and mock `stdio`/HTTP MCP tool discovery + `mcp__` namespacing + `allowed_tools` filtering.
   - `tests/api/routes.test.ts`: Supertest end-to-end API coverage for all CRUD routes, model fetch/import, KB markdown/URL import, and SSE streaming + approval resume.

---

## 12. Non-Functional Requirements & Acceptance Criteria

- **Single Port Dev/Prod:** Express serves API routes + Vite dev middleware (or built SPA assets in production) on port `3000`.
- **Clean Error Handling:** No silent crashes; malformed LLM outputs, broken MCP connections, or aborted SSE streams update `messages.status = 'error'` cleanly and surface actionable messages in the UI.
- **Verification Gate:** TypeScript compiles cleanly (`npm run build`), lint passes, and `npm test` executes the entire `tests/` suite green using the Fake LLM Provider.
