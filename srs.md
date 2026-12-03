# Software Requirements Specification (SRS): `agents-flows`

**Version:** 2.0 (Unified Core Platform + Visual Workflow Studio Specification)  
**App Name:** `agents-flows`  
**Architecture:** React 19 SPA (`@xyflow/react` v13 + `@dagrejs/dagre` + `zustand`) + Node.js / Express REST & SSE Backend + SQLite (`better-sqlite3` + `knex` + `sqlite-vec`)

---

## 1. Introduction & Scope

### 1.1 Purpose
`agents-flows` is a modular, extensible, local-first web application for creating, configuring, visually orchestrating, and conversing with **teams of AI agents and composable multi-team workflows**. Users manage LLM/embedder/reranker providers, models, agents, contacts, tools, skills, MCP servers, teams, reusable visual workflows, sessions, semantic agent memories, and a hybrid-RAG Knowledge Base through both dedicated CRUD screens and an n8n-inspired visual canvas studio.

### 1.2 Core Platform Capabilities (v1 Baseline Preserved)
- Full CRUD management (`LIST` with search/filters, `CREATE`, `UPDATE`, `DELETE`) for Providers, Models, Agents, Teams, Tools, Skills, MCPs, Sessions, Agent Memories, Knowledge Base (Categories, Tags, Articles, Media Uploads), and Global Settings.
- Real-time multi-agent session execution over **Server-Sent Events (SSE)** with reasoning/token streaming, tool call inspection, and **human-in-the-loop tool approval** with optional injected user notes.
- Four team workflow topologies: `orchestrator`, `sequential`, `router`, and `custom_dag`.
- Filesystem-watched `BaseTool` registry + 20 pre-made tools + `SKILL.md` progressive-disclosure skill bundles + local (`stdio`) and remote (`streamable_http` / `sse`) MCP integration.
- Built-in **Scriptable Fake LLM Provider** (`fake-llm`, `fake-embedder`, `fake-reranker`) and automated test suite under `tests/`.

### 1.3 Visual Workflow Studio & Hybrid RAG Capabilities (v2.0)
1. **Interactive Visual Canvas (`@xyflow/react` v13)**: Drag-and-drop creation, updating, deletion, selection, and wiring of **Providers**, **LLM Models**, **Embedders**, **Rankers**, **Tools**, **Memory Stores**, **Knowledge/Vector Retrievers**, **Agents**, **Teams**, **Start Triggers**, and **If-Else** branching nodes.
2. **n8n AI Dual-Port Topology**:
   - **Top / Bottom Typed Sub-Ports** for structural resource bindings (`Provider → Model/Embedder/Ranker`, `Model → Agent`, `Tools → Agent`, `Memory → Agent`, `Embedder/Ranker → Memory & Retriever`, `Agent ↔ Team`).
   - **Left / Right Execution Ports** for runtime control and data flow (`Start → Agent/Team/Retriever → If-Else → Next`, **Agent ↔ Agent loops**, **Team ↔ Team loops**, and **Team → Team chaining**).
3. **First-Class Reusable `workflows` Entity**: Save, version, clone, export/import JSON, validate, and execute multi-team / multi-agent visual workflows independently of single `teams`, with sessions able to target either a **Team** or a **Workflow**.
4. **Per-Node Instance Overrides**: Override `model`, `temperature`, `max_tokens`, `system_prompt`, `output_type`, or `output_schema` inside a specific workflow node without mutating the shared base `Agent`.
5. **Deterministic Loops & Multi-Case `If-Else` Evaluators**: Mandatory `max_iterations` safety caps (`1..20`), structured iteration state (`iteration`, `lastOutput`, `historySummary`), and named conditional handles (`case_1..case_N`, `else`) evaluated via JSON path, regex, keyword, numeric comparison, or LLM rubric.
6. **Vector Indexing & Reranking (`sqlite-vec`)**: Full backend chunking, embedding generation, `sqlite-vec` similarity search + lexical hybrid search, and reranking pipeline powering **Knowledge/Vector Retriever** nodes and optional semantic auto-recall on **Agent Memory** stores.
7. **Live Canvas Visualizer & Floating Test-Chat Window**: Real-time SSE overlay highlighting active nodes and animated edges on the canvas, paired with a collapsible Studio workspace and a draggable floating **Test & Chat** popup window supporting multi-turn conversation and inline tool approvals.

---

## 2. Technology Stack & Directory Structure

### 2.1 Core Dependencies
- **Runtime / Backend:** Node.js (`v22+`), `express`, `knex`, `better-sqlite3`, `sqlite-vec`, `dotenv`, `zod` (v4), `handlebars`, `chokidar`, `@modelcontextprotocol/sdk`, `@google/genai`, `cheerio`, `turndown`, `mathjs`, `adm-zip`, `multer`.
- **Frontend:** `react` (v19), `react-dom`, `vite`, `@tailwindcss/vite`, `tailwindcss` (v4), `@xyflow/react` (v13), `@dagrejs/dagre`, `zustand` (v5), `lucide-react`, `motion`.
- **Dev & Testing:** `typescript`, `tsx`, `vitest`, `supertest`, `@types/express`, `@types/better-sqlite3`, `@types/node`, `@types/supertest`, `@types/adm-zip`, `@types/multer`, `@types/turndown`.

### 2.2 Modular Project Layout
```text
/
├── data/
│   ├── app.sqlite                  # SQLite database file (configurable via DB_PATH)
│   ├── skills/                     # Local SKILL.md bundles (<slug>/SKILL.md + scripts/ + references/)
│   ├── tools/                      # Custom user-dropped BaseTool modules (*.ts / *.js / *.mjs)
│   └── uploads/                    # Uploaded media & Knowledge Base documents
├── src/
│   ├── App.tsx                     # Root SPA router & shell
│   ├── index.css                   # Tailwind v4 theme variables (dark/light) & serif editorial typography
│   ├── main.tsx
│   ├── client/                     # React SPA
│   │   ├── api.ts                  # Typed REST & SSE streaming client
│   │   ├── components/
│   │   │   ├── Layout.tsx          # Collapsible left sidebar & mobile drawer (no desktop breadcrumb bar)
│   │   │   ├── DataTable.tsx       # Reusable searchable/filterable resource tables
│   │   │   ├── DagEditor.tsx       # Legacy Team custom_dag editor
│   │   │   ├── UiPrimitives.tsx    # Shared editorial buttons, inputs, headers, banners
│   │   │   └── workflow/
│   │   │       ├── CustomNodes.tsx            # Start, Provider, Model, Tool, Memory, Retriever, Agent, Team, If-Else
│   │   │       ├── NodePalette.tsx            # Collapsible searchable drag-and-drop node library
│   │   │       ├── InspectorDrawer.tsx        # Collapsible node/edge inspector & KB search tester
│   │   │       ├── EdgeGuardModals.tsx        # Quick-create entity & Reassign Starting Agent modals
│   │   │       └── WorkflowTestChatWindow.tsx # Draggable floating multi-turn workflow test & approval chat
│   │   ├── context/                # ThemeContext (dark default / light)
│   │   ├── pages/                  # Dedicated CRUD + Chat + Visual Studio views
│   │   ├── store/
│   │   │   └── workflowStore.ts    # Zustand v5 canvas state, undo/redo, catalog, SSE runtime overlay
│   │   └── workflow/
│   │       ├── autoLayout.ts       # @dagrejs/dagre multi-layer graph auto-layout
│   │       └── graphRules.ts       # Port typing, isValidConnection rules, cycle detection
│   └── server/
│       ├── app.ts                  # Express app factory & startup initialization
│       ├── config/                 # env.ts, logger.ts (terminal structured logger w/ secret redaction)
│       ├── db/                     # database.ts, schema.ts (v1+v2 tables & triggers), seed.ts
│       ├── engine/
│       │   ├── workflowRunner.ts   # Team workflows + Visual Workflow graph runner + Agent invocation loop
│       │   ├── ifElseEvaluator.ts  # json_path, regex, keyword, numeric_compare, llm_rubric evaluator
│       │   ├── promptRenderer.ts   # Handlebars compilation + workflow iteration helpers
│       │   └── sseBroker.ts        # Multi-subscriber SSE run & approval coordinator
│       ├── mcps/                   # McpManager (lazy pooled stdio / streamable_http / sse clients)
│       ├── providers/              # BaseLlmAdapter + openai, anthropic, google, ollama, fake (chat/embed/rerank)
│       ├── routes/                 # Modular Express routers (/api/* including workflows.ts & canvas.ts)
│       ├── services/               # security.ts, fetchUrl.ts, searchWeb.ts, knowledgeSql.ts, vectorIndex.ts
│       ├── skills/                 # SkillsManager (chokidar + ZIP/URL/MD import)
│       └── tools/
│           ├── BaseTool.ts         # BaseTool abstract class & Zod contract
│           ├── registry.ts         # Chokidar directory watcher + DB sync + 6-step sequential executor
│           └── builtin/            # All 20 built-in tools (*.ts)
├── tests/
│   ├── api/                        # routes.test.ts, workflows-routes.test.ts
│   ├── db/                         # schema-triggers.test.ts, v2-schema-workflows.test.ts
│   ├── engine/                     # workflows.test.ts, workflow-canvas-runner.test.ts
│   └── tools/                      # pipeline.test.ts
├── server.ts                       # Express + Vite middleware entry point (single port)
├── README.md
├── user-manual.md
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
| `api_key` | `TEXT DEFAULT NULL` | Masked in API responses; nullable for local providers |
| `compatible_with` | `TEXT NOT NULL CHECK (compatible_with IN ('openai','anthropic','google','ollama','fake'))` | Protocol adapter |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| `updated_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |

**Pre-seeded Providers:**
1. `OpenAI` (`https://api.openai.com/v1`, `openai`)
2. `Anthropic` (`https://api.anthropic.com/v1`, `anthropic`)
3. `Google` (`https://generativelanguage.googleapis.com/v1beta`, `google`)
4. `llama.cpp` (`http://localhost:8080/v1`, `openai`)
5. `LM Studio` (`http://localhost:1234/v1`, `openai`)
6. `Ollama` (`http://localhost:11434`, `ollama`)
7. `Fake LLM` (`fake://localhost`, `fake`) — seeded in dev/test with `fake-llm`, `fake-embedder`, and `fake-reranker`.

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
| `model` | `INTEGER DEFAULT NULL REFERENCES models(id) ON UPDATE CASCADE ON DELETE RESTRICT` | Indexed; nullable when unbound; blocked from execution until configured |
| `temperature` | `REAL NOT NULL DEFAULT 0.5` | |
| `max_tokens` | `INTEGER DEFAULT NULL` | Sent only when non-null |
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
- `trg_agents_model_is_llm_insert` & `trg_agents_model_is_llm_update`: Abort with `RAISE(ABORT, 'Agent model must have type = llm')` unless the referenced model has `type = 'llm'`.
- `trg_agents_prevent_system_delete`: Abort with `RAISE(ABORT, 'System agents cannot be deleted')` when `OLD.is_system = 1`.

**Pre-seeded Agent:**
- `memories_agent` (`is_system = 1`) assigned strictly the 4 memory tools (`add_memory`, `search_memories`, `update_memory`, `delete_memory`).

### 3.4 `agent_contacts`
| Column | Type & Constraints | Notes |
|---|---|---|
| `agent` | `INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE` | Indexed |
| `contact` | `INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE` | Indexed |
| **Constraints** | `PRIMARY KEY (agent, contact)`, `CHECK (agent <> contact)` | Directed contact (`agent → contact`) |

### 3.5 `agents_memory_configs` (1:1 Memory Store Config) & `agents_memories` (1:N Facts)
Resolves the distinction between *"1 memory store per agent"* and individual memory entries:

**`agents_memory_configs` (1:1 per Agent):**
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `agent` | `INTEGER NOT NULL UNIQUE REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE` | Enforces at most 1 Memory Store per Agent |
| `name` | `TEXT NOT NULL DEFAULT 'Semantic Memory Store'` | Display label on canvas Memory node |
| `mode` | `TEXT NOT NULL DEFAULT 'hybrid' CHECK (mode IN ('persistent','session_buffer','hybrid'))` | Retention & recall behavior |
| `max_entries` | `INTEGER NOT NULL DEFAULT 200 CHECK (max_entries > 0)` | Pruning threshold |
| `top_k` | `INTEGER NOT NULL DEFAULT 5 CHECK (top_k > 0)` | Max semantic memories auto-recalled per turn |
| `auto_recall` | `BOOLEAN NOT NULL DEFAULT 1` | Auto-inject matching memories into system context |
| `embedder_model` | `INTEGER DEFAULT NULL REFERENCES models(id) ON UPDATE CASCADE ON DELETE SET NULL` | Must have `type = 'embedder'` (trigger-enforced) |
| `reranker_model` | `INTEGER DEFAULT NULL REFERENCES models(id) ON UPDATE CASCADE ON DELETE SET NULL` | Must have `type = 'reranker'` (trigger-enforced) |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| `updated_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |

**SQLite Triggers on `agents_memory_configs`:**
- `trg_memcfg_embedder_insert` & `trg_memcfg_embedder_update`: Abort unless `embedder_model` has `type = 'embedder'`.
- `trg_memcfg_reranker_insert` & `trg_memcfg_reranker_update`: Abort unless `reranker_model` has `type = 'reranker'`.

**`agents_memories` (1:N stored facts inside an Agent's Memory Store):**
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `agent` | `INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE` | Indexed (owner agent) |
| `category` | `TEXT DEFAULT NULL` | Indexed |
| `tags` | `TEXT NOT NULL DEFAULT '[]'` | JSON array of lowercase strings |
| `memory` | `TEXT NOT NULL` | |
| `memory_hash` | `TEXT NOT NULL` | SHA-256 of normalized trimmed `memory` |
| `session_id` | `INTEGER DEFAULT NULL REFERENCES sessions(id) ON UPDATE CASCADE ON DELETE SET NULL` | Origin session trace |
| `importance` | `REAL NOT NULL DEFAULT 1.0` | |
| `embedding_model_id` | `INTEGER DEFAULT NULL REFERENCES models(id) ON UPDATE CASCADE ON DELETE SET NULL` | Last embedder model used |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| `updated_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| **Constraint** | `UNIQUE (agent, memory_hash)` | Prevents duplicate memory text per agent |

### 3.6 `teams` & `teams_agents`
**`teams`:**
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `name` | `TEXT NOT NULL UNIQUE` | |
| `description` | `TEXT DEFAULT NULL` | |
| `workflow_type` | `TEXT NOT NULL DEFAULT 'orchestrator' CHECK (workflow_type IN ('orchestrator','sequential','router','custom_dag'))` | |
| `entry_agent` | `INTEGER DEFAULT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE RESTRICT` | Required for `orchestrator`, `router`, and `custom_dag` |
| `workflow_config` | `TEXT DEFAULT NULL` | JSON configuration for `custom_dag` nodes & conditional edges |
| `output_contract` | `TEXT NOT NULL DEFAULT 'last_message' CHECK (output_contract IN ('last_message','entry_agent_final','structured_json'))` | Normalized output contract when chaining teams |
| `output_schema` | `TEXT DEFAULT NULL` | JSON Schema validated when `output_contract = 'structured_json'` |
| `canvas_layout` | `TEXT DEFAULT NULL` | Optional `{ [nodeId]: { x, y } }` positions |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| `updated_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |

**`teams_agents`:**
| Column | Type & Constraints | Notes |
|---|---|---|
| `team` | `INTEGER NOT NULL REFERENCES teams(id) ON UPDATE CASCADE ON DELETE CASCADE` | Indexed |
| `agent` | `INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE RESTRICT` | Indexed |
| `position` | `INTEGER NOT NULL DEFAULT 0` | Execution order for `sequential` workflow |
| **Constraint** | `PRIMARY KEY (team, agent)` | |

**Membership Rule:** Setting `teams.entry_agent` guarantees `(team, entry_agent)` exists in `teams_agents` in the same transaction; removing the entry agent requires reassigning `entry_agent` first.

### 3.7 `workflows` (Reusable Visual Workflows)
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `name` | `TEXT NOT NULL UNIQUE` | |
| `description` | `TEXT DEFAULT NULL` | |
| `graph_json` | `TEXT NOT NULL` | Serialized React Flow `{ nodes, edges, viewport, schemaVersion }` |
| `input_schema` | `TEXT DEFAULT NULL` | Optional JSON Schema for workflow entry inputs |
| `is_reusable` | `BOOLEAN NOT NULL DEFAULT 1` | Marks workflow reusable / cloneable |
| `is_template` | `BOOLEAN NOT NULL DEFAULT 0` | Starter template flag |
| `version` | `INTEGER NOT NULL DEFAULT 1` | Incremented whenever `graph_json` is saved via `PATCH` |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| `updated_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |

### 3.8 `sessions` & `messages`
**`sessions`:**
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `title` | `TEXT NOT NULL` | Indexed |
| `description` | `TEXT DEFAULT NULL` | |
| `team` | `INTEGER DEFAULT NULL REFERENCES teams(id) ON UPDATE CASCADE ON DELETE RESTRICT` | Indexed; nullable when running a Workflow |
| `workflow` | `INTEGER DEFAULT NULL REFERENCES workflows(id) ON UPDATE CASCADE ON DELETE RESTRICT` | Indexed; nullable when running a Team |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| `updated_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| **Constraint** | `CHECK (team IS NOT NULL OR workflow IS NOT NULL)` | Each session binds to a Team or a Workflow |

**`messages`:**
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `session` | `INTEGER NOT NULL REFERENCES sessions(id) ON UPDATE CASCADE ON DELETE CASCADE` | Indexed |
| `invocation_id` | `TEXT DEFAULT NULL` | Indexed; isolates delegated LLM context |
| `parent_message_id` | `INTEGER DEFAULT NULL REFERENCES messages(id) ON UPDATE CASCADE ON DELETE SET NULL` | Links sub-runs to parent tool call |
| `agent_id` | `INTEGER DEFAULT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE SET NULL` | Indexed |
| `role` | `TEXT NOT NULL CHECK (role IN ('user','assistant','tool'))` | |
| `name` | `TEXT NOT NULL` | Agent name, tool name, or `'user'` |
| `called_by` | `TEXT DEFAULT NULL` | Calling agent name for tool/subagent rows |
| `content` | `TEXT DEFAULT NULL` | Message body or tool result text |
| `reasoning` | `TEXT DEFAULT NULL` | Thinking trace for `is_reasoner` models |
| `tool_calls` | `TEXT DEFAULT NULL` | JSON array `[{ id, name, arguments }]` |
| `tool_call_id` | `TEXT DEFAULT NULL` | Matches `tool_calls[].id` |
| `status` | `TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('streaming','pending_approval','approved','rejected','completed','error'))` | |
| `approval_note` | `TEXT DEFAULT NULL` | Optional user note injected into tool response |
| `prompt_tokens` | `INTEGER DEFAULT NULL` | |
| `completion_tokens` | `INTEGER DEFAULT NULL` | |
| `workflow_node_id` | `TEXT DEFAULT NULL` | Visual node ID that produced the message |
| `loop_iteration` | `INTEGER DEFAULT NULL` | 1-indexed iteration counter inside loops |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |

### 3.9 `tools`/`agents_tools`, `skills`/`agents_skills`, `mcps`/`agents_mcps`
- **`tools`**: `id`, `name` (`UNIQUE`), `description`, `inputs_schema_json`, `require_approval`, `is_enabled`, `source_path`. Joined via `agents_tools(agent, tool)`.
- **`skills`**: `id`, `name` (`UNIQUE`), `slug` (`UNIQUE`), `description`, `instructions`, `folder_path`, `source_url`, `has_scripts`, timestamps. Joined via `agents_skills(agent, skill)`.
- **`mcps`**: `id`, `name` (`UNIQUE`), `description`, `transport` (`stdio` | `streamable_http` | `sse`), `command`, `args`, `env`, `url`, `headers`, `is_enabled`, `require_approval`, `cached_tools`, timestamps. Joined via `agents_mcps(agent, mcp, allowed_tools)`.

### 3.10 Knowledge Base & Vector Indexing (`categories`, `tags`, `articles`, `articles_tags`, `media_uploads`, `kb_chunks`, `vec_meta`, `vec_*`)
- **`categories`**: `id`, `name`, `description`, `parent` (`CHECK (parent <> id)`), unique index `(IFNULL(parent, -1), LOWER(name))`, plus recursive CTE triggers preventing cycles (`trg_categories_no_cycle_update`) and duplicate branch names (`trg_categories_branch_unique_insert`, `trg_categories_branch_unique_update`).
- **`tags`**: `id`, `name` (`UNIQUE`), `description`.
- **`articles`**: `id`, `title` (`UNIQUE`), `content`, `category`, `source_type` (`manual` | `markdown` | `pdf` | `html`), `source_uri`, timestamps.
- **`articles_tags`**: `(article, tag)` composite PK.
- **`media_uploads`**: `id`, `filename`, `mime_type`, `storage_path`, `size_bytes`, `article_id`, `created_at`.
- **`kb_chunks`**: `id`, `article_id` (FK cascade), `chunk_index`, `content`, `token_count`, `embedder_model_id`, `UNIQUE (article_id, chunk_index)`.
- **`vec_meta`**: `table_name` (`PRIMARY KEY`), `dimensions`, `embedder_model_id`, `updated_at`.
- **`vec_kb_chunks` & `vec_agent_memories` (`sqlite-vec` virtual tables)**: Created/rebuilt dynamically when embedding dimensions are initialized; store `rowid` + `embedding float[dim]`.

### 3.11 `settings`
- `key` (`TEXT PRIMARY KEY`), `value` (`TEXT NOT NULL` JSON), `updated_at`. Keys: `engine_limits`, `search_provider`, `workspace_root`, `ui_preferences`.

---

## 4. LLM Provider, Embedding & Reranking Adapter Layer

### 4.1 Unified `BaseLlmAdapter` Interface
All adapters implement:
- `listModels(provider): Promise<DiscoveredModel[]>`
- `streamChat(request: ChatRequest, signal: AbortSignal): AsyncIterable<LlmStreamEvent>` (`reasoning_delta`, `content_delta`, `tool_call_delta`, `usage`, `done`)
- `embed(provider, model, texts: string[]): Promise<number[][]>` (OpenAI `/embeddings`, Google `embedContent`, Ollama `/api/embed`, and deterministic hash-vector embeddings for `fake`)
- `rerank?(provider, model, query: string, documents: string[]): Promise<Array<{ index: number; score: number }>>` (reranker endpoints + token-overlap/LLM scoring fallback)

### 4.2 Provider-Specific Parameter Mapping
- **`openai` (OpenAI, llama.cpp, LM Studio):** Sends `temperature`, `max_tokens` (when non-null), `top_p`, `presence_penalty`; sets `response_format` when `output_type = 'json'`; omits tools if `trained_tool_calling === false`.
- **`anthropic`:** Sends `system` separately, `max_tokens` (default fallback `4096`), `temperature` OR `top_p`, optional `top_k`, and maps thinking blocks to `reasoning_delta`.
- **`google` (`@google/genai`):** Maps `systemInstruction`, `generationConfig` (`temperature`, `topP`, `topK`, `maxOutputTokens`, `responseMimeType`, `responseSchema`).
- **`ollama`:** Native `/api/chat`, `/api/tags`, `/api/show`, supporting `temperature`, `top_p`, `top_k`, `min_p`, `repeat_penalty`, `presence_penalty`, `num_predict`, `num_ctx`, and reasoning tokens.
- **`fake`:** Deterministic in-process provider supporting scriptable test queues, `/tool:<name> <json>` manual testing, `fake-llm`, `fake-embedder`, and `fake-reranker`.

### 4.3 Model Fetching (`POST /api/providers/:id/fetch-models` & `import-models`)
Queries provider discovery endpoints, previews inferred specs (`type`, `context_size`, `is_reasoner`, `has_vision_capability`, `trained_tool_calling`), inserts newly selected models, and preserves existing user-customized capability fields on `(provider, name)`.

---

## 5. Visual Canvas Topology, Node Specifications & Edge Safeguards

### 5.1 n8n-Style Dual-Port Rules (`isValidConnection`)
Every handle displays a clear port label, typed connector styling, and tooltip describing accepted source/target node types.

#### A. Structural / Configuration Sub-Ports (Top & Bottom Handles)
| Source Node (Port) | Target Node (Port) | Cardinality | Synced DB / Config Effect |
|---|---|---|---|
| **Provider** (`struct_out`) | **Model / Embedder / Ranker** (`in_provider`) | `1 : N` | Sets `models.provider = provider.id` |
| **LLM Model** (`struct_out`) | **Agent** (`in_model`) | `1 : N` | Sets `agents.model = model.id` |
| **Tool** (`struct_out`) | **Agent** (`in_tools`) | `M : N` | Upserts `(agent, tool)` in `agents_tools` |
| **Memory Store** (`struct_out`) | **Agent** (`in_memory`) | `1 : 1` | Binds `agents_memory_configs.agent = agent.id` |
| **Embedder** (`struct_out`) | **Memory Store** / **Knowledge Retriever** (`in_embedder`) | `1 : N` | Configures vector embedding model |
| **Ranker** (`struct_out`) | **Memory Store** / **Knowledge Retriever** (`in_reranker`) | `1 : N` | Configures post-retrieval reranking |
| **Agent** (`struct_out`) | **Team** (`in_agents`) | `M : N` | Upserts `(team, agent)` in `teams_agents` |
| **Team** (`struct_out_entry`) | **Agent** (`in_entry_agent`) | `1 : 1` per Team | Sets `teams.entry_agent = agent.id` |

**Strict Rejection Guards:**
- Connecting an `embedder` or `reranker` model to an Agent's `in_model` port is rejected immediately.
- Connecting a second `Memory Store` to an Agent or a second `Provider` to a Model is rejected.

#### B. Runtime Execution & Data-Flow Ports (Left & Right Handles)
| Source Node (Port) | Target Node (Port) | Semantics |
|---|---|---|
| **Start Trigger** (`exec_out`) | **Agent** / **Team** / **If-Else** / **Knowledge Retriever** (`exec_in`) | Workflow entry point receiving `{ prompt, variables }` |
| **Agent** (`exec_out`) | **Agent** / **Team** / **If-Else** / **Knowledge Retriever** (`exec_in`) | Sequential transition or Agent ↔ Agent loop-back |
| **Team** (`exec_out`) | **Team** / **Agent** / **If-Else** / **Knowledge Retriever** (`exec_in`) | Cross-team composition (`Team A → Team B`) or Team ↔ Team loop |
| **Knowledge Retriever** (`exec_out`) | **Agent** / **Team** / **If-Else** (`exec_in`) | Passes retrieved + reranked context chunks |
| **If-Else** (`case_1..case_N`, `else`) | **Agent** / **Team** / **If-Else** / **Knowledge Retriever** (`exec_in`) | Conditional routing or bounded backward loop edge |

### 5.2 Supported Node Types & Overrides
1. **`start`**: Workflow entry trigger with optional `defaultPrompt`.
2. **`provider`**: Infrastructure node representing an LLM/embedding provider.
3. **`model`**: Typed `llm`, `embedder`, or `reranker` model node.
4. **`tool`**: Discovered tool node with inspector toggles for `is_enabled` and `require_approval`.
5. **`memory`**: 1:1 `agents_memory_configs` node (`mode`, `top_k`, `auto_recall`, embedder/reranker links).
6. **`knowledge_retriever`**: Hybrid/vector/lexical KB search node (`topK`, `minScore`, `searchMode`, `embedderId`, `rerankerId`) with in-inspector reindex and live search preview.
7. **`agent`**: Shows model badge, attached sub-ports, live SSE status/approvals, **"Unconfigured: needs LLM model"** warning badge when `model` is `NULL`, and **Override Base Agent Settings** (`model_id`, `temperature`, `system_prompt`) scoped to the workflow node instance.
8. **`team`**: Executable team container displaying `workflow_type`, `entry_agent`, and configurable `output_contract` (`last_message`, `entry_agent_final`, `structured_json`).
9. **`if_else`**: Multi-case router (`case_1..case_N`, `else`) supporting `keyword`, `json_path`, `regex`, `numeric_compare`, and `llm_rubric` evaluators plus mandatory `maxIterations` (`1..20`).

### 5.3 Edge Deletion & Mutation Safeguards
- **Deleting `Agent → Team` Membership Edge when Agent is `entry_agent`:** Intercepted with the **Reassign Starting Agent** modal requiring selection of a remaining member before committing atomic removal via `DELETE /api/canvas/sync-binding`.
- **Deleting `Model → Agent` Edge:** Persists `agents.model = NULL` and marks the Agent node **"Unconfigured: needs LLM model"**; server pre-flight validation blocks running until rebound or overridden.

---

## 6. Execution Engine, Loop State & Hybrid RAG

### 6.1 Handlebars Rendering & Context Isolation (`invocation_id`)
- Agent system prompts compile via Handlebars with `{ date, agent, team, contacts, teamMembers, skills, tools, outputSchema, workflow, nodes }`, where `workflow` exposes `{ iteration, lastOutput, historySummary }`.
- Every agent invocation gets a unique `invocation_id` (UUID) so parent/root chats and nested `delegate_to` / `message_to` / `remind_me` sub-runs reconstruct strictly valid `assistant(tool_calls) → tool(tool_call_id)` histories.
- **Engine Guards (`settings.engine_limits`):** `max_tool_steps` (default `25`), `max_delegation_depth` (default `5`), `tool_timeout_ms` (default `30000`, skipped for orchestration tools `delegate_to`, `message_to`, `remind_me`), and `AbortController` cancellation on **Stop**.

### 6.2 Team Workflow Topologies & Visual Workflow Graph Runner
- **Team Modes:** `orchestrator`, `sequential`, `router`, and `custom_dag`.
- **Visual Workflow Runner (`WorkflowEngine.runWorkflow`):**
  1. Validates all reachable `Agent` and `Team` nodes have an effective LLM model and valid loop caps.
  2. Traverses from `start` along `execution` edges, maintaining `WorkflowExecutionState` (`runId`, `initialPrompt`, `iteration`, `maxIterations`, `lastOutput`, `lastJson`, `historySummary`, `nodes`, `vars`).
  3. Dispatches `agent` (with `overrides`, attached `knowledge_retriever` context, and semantic memory `auto_recall`), `team` (enforcing `output_contract`), `knowledge_retriever` (`hybrid` / `vector` / `lexical` + optional reranker), and `if_else` (ordered evaluator matching + cycle `maxIterations` guard).
  4. Persists `workflow_node_id` and `loop_iteration` onto `messages` and emits live SSE frames for canvas visualization.

### 6.3 Vector Indexing & Reranking Pipeline (`vectorIndex.ts`)
- Splits KB `articles` into overlapping chunks in `kb_chunks`, embeds via the active `embedder` model into `vec_kb_chunks`, and supports `hybrid` (vector cosine distance + lexical overlap), `vector`, and `lexical` retrieval with optional `reranker` scoring.
- Indexes `agents_memories` rows into `vec_agent_memories` when an Agent's Memory Store has an `embedder_model` assigned, enabling automatic semantic recall into prompts (`auto_recall = 1`).

---

## 7. Tooling, Skills, MCPs & Knowledge Base Security

### 7.1 6-Step Sequential Tool Execution Pipeline
When an agent issues `tool_calls`, tools run **sequentially**:
1. **Authorization Check** (registered, enabled, assigned to calling agent).
2. **Zod Input Validation** (`inputsSchema.safeParse`).
3. **Typed Parsing**.
4. **Human-in-the-Loop Approval Gate** (persists `pending_approval`, emits SSE `approval_required`, waits for `{ approved, note }`, injects `approval_note` into the tool reply).
5. **Sandboxed Execution** (bounded by `tool_timeout_ms` for leaf tools).
6. **Result Persistence & SSE Emission** (`tool_result`).

### 7.2 Pre-Made Tools (20 Built-In)
`delegate_to`, `message_to`, `create_subagent` (strict tool subset least-privilege), `bash`, `read_file`, `list`, `update_file`, `find_in_file`, `replace_in_file`, `fetch_url` (SSRF-guarded Readability + Turndown), `search_web` (Brave/Tavily/Serper/SearXNG/DuckDuckGo), `add_memory`, `search_memories`, `update_memory`, `delete_memory`, `remind_me` (routes to system `memories_agent` with `memoryOwnerId`), `calculate` (`mathjs`), `knowledge_sql` (SQLite authorizer restricted strictly to KB tables; writes pause for approval), `use_skill`, and `run_skill_script`.

### 7.3 Progressive-Disclosure Skills & MCP Servers
- **Skills (`data/skills/<slug>/SKILL.md`):** Watched via `chokidar`; importable via raw `.md`, `.zip` archive, or URL; Tier-1 metadata in prompt, Tier-2 via `use_skill`, Tier-3 via `run_skill_script`.
- **MCPs (`@modelcontextprotocol/sdk`):** Supports `stdio`, `streamable_http`, and `sse` with lazy connection pooling, idle cleanup, tool caching (`cached_tools`), per-agent `allowed_tools`, and `mcp__<name>__<tool>` namespacing.

---

## 8. API Endpoints & SSE Event Contract (`/api/*`)

All endpoints validate inputs via **Zod** and return `{ data }` or `{ error, details }`:
- **Providers:** `/api/providers`, `/api/providers/:id`, `/api/providers/:id/fetch-models`, `/api/providers/:id/import-models`
- **Models:** `/api/models`, `/api/models/:id`
- **Agents:** `/api/agents`, `/api/agents/:id`, `/api/agents/preview-prompt`, `GET/PUT /api/agents/:id/memory-config`
- **Tools / Skills / MCPs:** `/api/tools`, `/api/tools/:id`, `/api/tools/resync`; `/api/skills`, `/api/skills/import-url`, `/api/skills/upload`, `/api/skills/:id`; `/api/mcps`, `/api/mcps/:id`, `/api/mcps/:id/sync`
- **Teams:** `/api/teams`, `/api/teams/:id` (supports `output_contract`, `output_schema`, `canvas_layout`)
- **Workflows & Canvas:**
  - `GET /api/workflows`, `POST /api/workflows`, `GET /api/workflows/:id`, `PATCH /api/workflows/:id`, `DELETE /api/workflows/:id`
  - `POST /api/workflows/:id/clone`, `POST /api/workflows/:id/validate`, `POST /api/workflows/validate-graph`
  - `POST /api/workflows/:id/run` (auto-creates or reuses `sessionId`, streams SSE)
  - `POST /api/canvas/sync-binding`, `DELETE /api/canvas/sync-binding`
- **Sessions & Streaming:** `/api/sessions`, `/api/sessions/:id`, `POST /api/sessions/:id/runs`, `GET /api/sessions/:id/events`, `POST /api/sessions/:id/messages/:messageId/approve`, `POST /api/sessions/:id/stop`
- **Memories & Knowledge Base:** `/api/memories`, `/api/memories/configs`, `POST /api/memories/reindex`, `/api/kb/categories`, `/api/kb/tags`, `/api/kb/articles`, `/api/kb/articles/import-url`, `/api/kb/uploads`, `POST /api/kb/reindex`, `POST /api/kb/search`
- **Settings:** `GET /api/settings`, `PUT /api/settings/:key`

### 8.1 SSE Event Contract
- `session_bound`: `{ sessionId, workflowId }`
- `run_started`: `{ sessionId, runId, entryAgent }`
- `node_started`: `{ workflowNodeId, nodeType, label, iteration }`
- `node_completed`: `{ workflowNodeId, status, durationMs, outputPreview }`
- `edge_traversed`: `{ edgeId, sourceNodeId, targetNodeId, handleId, condition }`
- `loop_iteration`: `{ loopKey, iteration, maxIterations }`
- `agent_handoff`: `{ fromAgent, toAgent, reason, invocationId }`
- `reasoning_delta`: `{ messageId, agentName, delta }`
- `token`: `{ messageId, agentName, delta }`
- `tool_call`: `{ messageId, toolCallId, toolName, arguments, calledBy }`
- `approval_required`: `{ messageId, toolCallId, toolName, arguments, calledBy, workflowNodeId? }`
- `tool_result`: `{ messageId, toolCallId, toolName, status, content, approvalNote }`
- `usage`: `{ messageId, promptTokens, completionTokens }`
- `error`: `{ message, code }`
- `done`: `{ sessionId, status }`

---

## 9. Frontend UI/UX Specification

1. **Workspace Layout & Theming:**
   - **Collapsible Main Left Sidebar:** Can collapse to a compact icon rail (`w-14`) or expand (`w-64`), grouping *Workspace* (`Sessions`), *Orchestration* (`Workflows`, `Teams`, `Agents`, `Memories`), *Capabilities* (`Tools`, `Skills`, `MCPs`), *Infrastructure* (`Providers`, `Models`), *Knowledge Base* (`Articles`, `Categories`, `Tags`), and *System* (`Settings`).
   - **Maximized Content Viewport:** Desktop horizontal breadcrumb bar is omitted so views—especially the full-height Visual Workflow Studio—maximize vertical screen real estate (mobile retains a compact drawer header).
   - **Editorial Typography & Themes:** Dark default (`#070709`/`#0c0c0f`) + Light warm-paper theme (`#faf9f6`), using `"Times New Roman", Times, Georgia, serif` with monospace strictly for technical code/JSON/IDs.
2. **Visual Workflow Studio (`Orchestration → Workflows`):**
   - **Collapsible Left Node Library (`NodePalette`):** Searchable catalog of existing & new nodes, collapsible to a slim vertical rail.
   - **React Flow v13 Canvas:** Multi-layer switcher (`All Layers`, `Execution Flow`, `Architecture`), Undo/Redo, `@dagrejs/dagre` Auto-Layout, Graph Validation, JSON Export/Import, Save / Save Copy, and **Test Workflow** button beside Save.
   - **Collapsible Right Inspector (`InspectorDrawer`):** Context-sensitive node/edge configuration, per-node overrides, `If-Else` case editor, Memory Store config, and Knowledge Retriever reindex/search tester, collapsible to a slim vertical rail.
   - **Floating Test & Chat Popup Window (`WorkflowTestChatWindow`):** Toggled from the **Test Workflow** button beside Save; draggable over the canvas, maintains multi-turn workflow chat across the same session (`New Chat` reset button, `Stop` control, inline tool approval cards, live node trace strip), and closes/hides via its small **`X`** button while preserving state.

---

## 10. Testing & Acceptance Criteria

- **Single Port Runtime:** Express serves `/api/*` + Vite dev middleware (or production `dist/`) on a single HTTP port (`3000` default).
- **Automated Test Suites (`npm test` via Vitest + Supertest):**
  1. `tests/db/schema-triggers.test.ts`: Core FKs, model type triggers, system agent protection, category cycle/branch triggers.
  2. `tests/db/v2-schema-workflows.test.ts`: `agents_memory_configs` 1:1 & embedder/reranker triggers, `workflows` CRUD, `sessions` targeting `workflow` vs `team`, `kb_chunks` + `sqlite-vec` search.
  3. `tests/tools/pipeline.test.ts`: 6-step tool pipeline, approvals, notes, and `knowledge_sql` table guards.
  4. `tests/engine/workflows.test.ts`: Multi-agent `orchestrator`, `sequential`, `router`, `custom_dag`, subagent subset checks, `remind_me` memory isolation.
  5. `tests/engine/workflow-canvas-runner.test.ts`: Multi-team chaining, `If-Else` evaluators (`json_path`, `regex`, `keyword`, `numeric_compare`, `llm_rubric`), bounded loops (`maxIterations`), node overrides, vector retrieval & reranking.
  6. `tests/api/routes.test.ts` & `tests/api/workflows-routes.test.ts`: End-to-end REST CRUD, model discovery/import, canvas sync bindings, graph validation, and direct SSE workflow runs.
- **Verification Gate:** `npm run build`, `npm run lint` (`tsc --noEmit`), and `npm test` must all pass with zero errors.
