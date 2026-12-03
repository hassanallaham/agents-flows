# Software Requirements Specification (SRS v2.0): `agents-flows` Visual Workflow Studio

**Document:** `new-srs.md` (Supersedes/Extends v1 `srs.md`)  
**Version:** 2.0 (Implementation-Ready)  
**App Name:** `agents-flows`  
**Architecture:** React 19 SPA (`@xyflow/react` + `@dagrejs/dagre` + `zustand`) + Node.js / Express REST & SSE Backend + SQLite (`better-sqlite3` + `knex` + `sqlite-vec`)

---

## 1. Executive Summary & Scope

### 1.1 Vision
Transform **agents-flows** from a form-driven multi-agent dashboard into an **n8n-inspired visual AI orchestration studio** while preserving 100% of v1 capabilities (CRUD pages, 20 built-in tools, 6-step sequential tool pipeline with human-in-the-loop approvals, `SKILL.md` bundles, MCP servers, terminal observability, and Fake LLM testing).

### 1.2 New Capabilities in v2.0
1. **Interactive Visual Canvas (`@xyflow/react` latest v12+)**: Drag-and-drop creation, updating, deletion, selection, and wiring of **Providers**, **LLM Models**, **Embedders**, **Rankers**, **Tools**, **Memory Stores**, **Knowledge/Vector Retrievers**, **Agents**, **Teams**, **Start Triggers**, and **If-Else** branching nodes.
2. **n8n AI Dual-Port Topology**:
   - **Top / Bottom Typed Sub-Ports** for structural resource bindings (`Provider → Model/Embedder/Ranker`, `Model → Agent`, `Tools → Agent`, `Memory → Agent`, `Embedder/Ranker → Memory & Retriever`, `Agent ↔ Team`).
   - **Left / Right Execution Ports** for runtime control and data flow (`Start → Agent/Team → If-Else → Next`, **Agent ↔ Agent loops**, **Team ↔ Team loops**, and **Team → Team chaining**).
3. **First-Class Reusable `workflows` Entity**: Save, version, clone, export/import, and execute multi-team / multi-agent workflows independently of single `teams`, with sessions able to run either a **Team** or a **Workflow**.
4. **Per-Node Instance Overrides**: Override `model`, `temperature`, `max_tokens`, `system_prompt`, or `output_schema` inside a specific workflow/team node without mutating the shared base `Agent`.
5. **Deterministic Loops & Multi-Case `If-Else` Evaluators**: Mandatory `max_iterations` caps, structured iteration state (`iteration`, `lastOutput`, `historySummary`), and named conditional handles (`case_1..case_N`, `else`) evaluated via JSON path, regex, keyword, numeric comparison, or LLM rubric.
6. **Vector Indexing & Reranking (`sqlite-vec`)**: Working backend embedding + similarity search + reranking pipeline powering **Knowledge/Vector Retriever** nodes and optional semantic recall on **Agent Memory** nodes.
7. **Live Execution Visualizer**: Real-time SSE overlay animating traversed edges, highlighting active nodes, displaying loop iteration counts, and supporting inline tool approvals directly on canvas nodes.

---

## 2. Technology Stack Additions (Latest Stable Versions)

All existing v1 dependencies remain in place, plus:

| Package | Role | Notes |
|---|---|---|
| `@xyflow/react` (v12+) | Visual node/edge canvas | Replaces legacy `reactflow`; custom nodes, typed handles, minimap, controls, `isValidConnection` |
| `@dagrejs/dagre` (or `elkjs`) | Automatic graph layout | Formats complex multi-layer graphs including cyclic loop edges |
| `zustand` | Canvas & runtime overlay store | Undo/redo history stacks, dirty-state tracking, live SSE node/edge execution state |

---

## 3. Core Architectural Rules: Port Typing & Graph Semantics

To prevent ambiguity between **resource configuration** and **runtime execution**, the canvas enforces strict n8n-style handle separation:

### 3.1 Port Visual Language & Connection Rules (`isValidConnection`)
Every handle displays a clear label, color-coded connector shape, and hover tooltip describing accepted source/target node types.

#### A. Structural / Configuration Sub-Ports (Top & Bottom Handles)
| Source Node (Output Port) | Target Node (Input Port) | Cardinality | DB / Config Effect |
|---|---|---|---|
| **Provider** (`Out: Models`) | **Model (LLM)** / **Embedder** / **Ranker** (`In: Provider [1]`) | `1 : N` | Sets `models.provider = provider.id` |
| **Model (LLM)** (`Out: Used by Agents`) | **Agent** bottom port (`In: LLM Model [1]`) | `1 : N` | Sets `agents.model = model.id` (or node override if workflow-scoped) |
| **Tool** (`Out: Assigned Tool`) | **Agent** bottom port (`In: Tools [Many]`) | `M : N` | Upserts `(agent, tool)` in `agents_tools` (or node tool override) |
| **Memory Store** (`Out: Agent Memory`) | **Agent** bottom port (`In: Memory [1]`) | `1 : 1` | Binds `agents_memory_configs.agent = agent.id` |
| **Embedder** (`Out: Embeddings`) | **Memory Store** / **Knowledge Retriever** bottom port (`In: Embedder [1]`) | `1 : N` | Enables vector indexing & semantic search for that Memory/Retriever |
| **Ranker** (`Out: Reranker`) | **Memory Store** / **Knowledge Retriever** bottom port (`In: Ranker [0..1]`) | `1 : N` | Enables post-retrieval cross-encoder/LLM reranking |
| **Agent** (`Out: Team Member`) | **Team** bottom/member port (`In: Agents [Many]`) | `M : N` | Upserts `(team, agent)` in `teams_agents` |
| **Team** (`Out: Starting Agent`) | **Agent** (`In: Team Entry`) | `1 : 1` per Team | Sets `teams.entry_agent = agent.id` (auto-ensuring membership) |

**Strict Rejection Guards:**
- Connecting an `Embedder` or `Ranker` to an Agent's `In: LLM Model [1]` port is rejected immediately by `isValidConnection` (matching the SQLite `trg_agents_model_is_llm_*` triggers).
- Connecting two `Memory Store` nodes to one `Agent` is rejected (or replaces the existing 1:1 Memory edge after confirmation).
- Connecting two `Provider` nodes to one `Model` is rejected (`1:1` parent provider).

#### B. Runtime Execution & Data-Flow Ports (Left & Right Handles)
| Source Node (Output Port) | Target Node (Input Port) | Semantics |
|---|---|---|
| **Start Trigger** (`Out: User Input`) | **Agent** / **Team** / **If-Else** / **Knowledge Retriever** (`In: Payload`) | Workflow entry point receiving `{ prompt, variables }` |
| **Agent** (`Out: Agent Output`) | **Agent** / **Team** / **If-Else** / **Knowledge Retriever** (`In: Payload`) | Sequential handoff, workflow transition, or loop-back edge |
| **Team** (`Out: Team Output`) | **Team** / **Agent** / **If-Else** / **Knowledge Retriever** (`In: Payload`) | Cross-team chaining (`Team A result → Team B input`) or Team↔Team loop |
| **Knowledge Retriever** (`Out: Context Chunks`) | **Agent** / **Team** / **If-Else** (`In: Context / Payload`) | Injects retrieved + reranked Markdown/chunk evidence |
| **If-Else** (`Out: case_1`, `case_2`, ..., `else`) | **Agent** / **Team** / **If-Else** / **Knowledge Retriever** (`In: Payload`) | Conditional routing; any case edge may point backward to form a bounded loop |

### 3.2 Canvas Layer Modes
To keep large graphs uncluttered, the canvas toolbar provides 3 instant view filters (sharing the same underlying saved graph):
1. **All Layers:** Shows both Architecture wiring and Execution flow.
2. **Architecture Mode:** Focuses on Providers, Models/Embedders/Rankers, Tools, Memory Stores, Agents, and Team memberships.
3. **Execution Flow Mode:** Collapses sub-port cards inside Agents/Teams (like n8n compact AI nodes) to highlight Start → Teams/Agents → Retrievers → If-Else → Loops.

---

## 4. Database Schema Updates & Fixes (SQLite)

All v1 tables remain backwards-compatible. The following tables, columns, and virtual tables are added:

### 4.1 Fixing `agents_memories` vs. `1:1` Agent Memory Config (`agents_memory_configs`)
Resolves the v1 ambiguity between *"1 memory per agent"* and multi-row memory facts:
- **`agents_memory_configs` (1:1 per Agent):**
  | Column | Type & Constraints | Notes |
  |---|---|---|
  | `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
  | `agent` | `INTEGER NOT NULL UNIQUE REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE` | Guarantees at most 1 Memory Store per Agent |
  | `name` | `TEXT NOT NULL DEFAULT 'Default Memory'` | Display label on canvas Memory node |
  | `mode` | `TEXT NOT NULL DEFAULT 'persistent' CHECK (mode IN ('persistent','session_buffer','hybrid'))` | Controls retention & recall behavior |
  | `max_entries` | `INTEGER NOT NULL DEFAULT 200 CHECK (max_entries > 0)` | Soft cap / pruning threshold |
  | `top_k` | `INTEGER NOT NULL DEFAULT 5 CHECK (top_k > 0)` | Max semantic memories auto-recalled per turn |
  | `auto_recall` | `BOOLEAN NOT NULL DEFAULT 1` | Auto-inject top matching memories into prompt context |
  | `embedder_model` | `INTEGER DEFAULT NULL REFERENCES models(id) ON UPDATE CASCADE ON DELETE SET NULL` | Must have `type = 'embedder'` (enforced by SQLite trigger) |
  | `reranker_model` | `INTEGER DEFAULT NULL REFERENCES models(id) ON UPDATE CASCADE ON DELETE SET NULL` | Must have `type = 'reranker'` (enforced by SQLite trigger) |
  | `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
  | `updated_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
- **`agents_memories` (1:N facts inside an Agent's Memory Store):**
  Retains all v1 columns (`id`, `agent`, `category`, `tags`, `memory`, `memory_hash`, `created_at`, `updated_at`, `UNIQUE(agent, memory_hash)`) and adds:
  - `session_id INTEGER DEFAULT NULL REFERENCES sessions(id) ON UPDATE CASCADE ON DELETE SET NULL` (optional origin trace for `session_buffer`/`hybrid` mode)
  - `importance REAL NOT NULL DEFAULT 1.0`
  - `embedding_model_id INTEGER DEFAULT NULL REFERENCES models(id) ON UPDATE CASCADE ON DELETE SET NULL`
- **SQLite Triggers on `agents_memory_configs`:**
  - `trg_memcfg_embedder_check` (`BEFORE INSERT/UPDATE OF embedder_model WHEN NEW.embedder_model IS NOT NULL`): aborts unless `type = 'embedder'`.
  - `trg_memcfg_reranker_check` (`BEFORE INSERT/UPDATE OF reranker_model WHEN NEW.reranker_model IS NOT NULL`): aborts unless `type = 'reranker'`.

### 4.2 Dedicated `workflows` Table (Reusable Visual Workflows)
| Column | Type & Constraints | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | |
| `name` | `TEXT NOT NULL UNIQUE` | |
| `description` | `TEXT DEFAULT NULL` | |
| `graph_json` | `TEXT NOT NULL` | Serialized React Flow `{ nodes, edges, viewport, schemaVersion }` |
| `input_schema` | `TEXT DEFAULT NULL` | Optional JSON Schema for reusable workflow inputs |
| `is_reusable` | `BOOLEAN NOT NULL DEFAULT 1` | Marks workflow available as template / subflow |
| `is_template` | `BOOLEAN NOT NULL DEFAULT 0` | Built-in or user-saved starter template |
| `version` | `INTEGER NOT NULL DEFAULT 1` | Incremented on structural save |
| `created_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |
| `updated_at` | `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP` | |

### 4.3 `teams` Enhancements (Team Output Contract & Visual Layout)
Extend `teams` with:
- `output_contract TEXT NOT NULL DEFAULT 'last_message' CHECK (output_contract IN ('last_message','entry_agent_final','structured_json'))`
- `output_schema TEXT DEFAULT NULL` (JSON Schema enforced when `output_contract = 'structured_json'`, validated and parsed before passing output to downstream Teams or `If-Else` nodes)
- `canvas_layout TEXT DEFAULT NULL` (optional React Flow node positions `{ [nodeId]: { x, y } }` for the Team's internal view)

### 4.4 `sessions` & `messages` Enhancements
Extend `sessions` so a session can execute **either** a `team` **or** a saved `workflow`:
- `team INTEGER DEFAULT NULL REFERENCES teams(id) ON UPDATE CASCADE ON DELETE RESTRICT` (becomes nullable)
- `workflow INTEGER DEFAULT NULL REFERENCES workflows(id) ON UPDATE CASCADE ON DELETE RESTRICT`
- `CHECK (team IS NOT NULL OR workflow IS NOT NULL)`

Extend `messages` for visual node/loop observability:
- `workflow_node_id TEXT DEFAULT NULL` (React Flow node ID that produced the message)
- `loop_iteration INTEGER DEFAULT NULL` (1-indexed iteration number when running inside a cyclic loop)

### 4.5 Vector Indexing Tables (`sqlite-vec`)
- **`kb_chunks`**:
  - `id INTEGER PRIMARY KEY AUTOINCREMENT`
  - `article_id INTEGER NOT NULL REFERENCES articles(id) ON UPDATE CASCADE ON DELETE CASCADE`
  - `chunk_index INTEGER NOT NULL`
  - `content TEXT NOT NULL`
  - `token_count INTEGER NOT NULL DEFAULT 0`
  - `embedder_model_id INTEGER DEFAULT NULL REFERENCES models(id) ON UPDATE CASCADE ON DELETE SET NULL`
  - `UNIQUE (article_id, chunk_index)`
- **`vec_kb_chunks` & `vec_agent_memories` (`sqlite-vec` virtual tables):**
  - Created dynamically when an `embedder` model dimension is known (defaulting to dimension metadata stored on `models` or probed on first embed call), storing `rowid` + `embedding float[dim]`.
  - When the active `embedder` model changes on a Retriever or Memory Store, dirty chunks/memories are re-indexed automatically in the background or on demand via `POST /api/kb/reindex` and `POST /api/memories/reindex`.

---

## 5. Node Specifications, Overrides & Edge Deletion Safety

### 5.1 Supported Visual Node Types
1. **`provider` Node:** Create/update/delete provider (`name`, `base_url`, `compatible_with`, masked `api_key`, **Fetch & Import Models** action).
2. **`model` (`llm` / `embedder` / `reranker`) Node:** Create/update/delete model specs (`type`, `context_size`, `is_reasoner`, `has_vision_capability`, `trained_tool_calling`).
3. **`tool` Node:** Represents any discovered `BaseTool` or synced MCP tool; allows toggling `is_enabled` and `require_approval` directly in the inspector.
4. **`memory` Node (`agents_memory_configs`):** Configures `mode`, `max_entries`, `top_k`, `auto_recall`, optional `embedder` + `reranker` sub-ports, and lists/edits stored `agents_memories` facts.
5. **`knowledge_retriever` Node:** Connects to `Embedder [1]` and optional `Ranker [0..1]`; configures KB category/tag filters, `top_k`, `min_score`, and search mode (`vector`, `lexical`, `hybrid`).
6. **`agent` Node:**
   - Displays Agent name, linked LLM model badge, assigned tools/memory pills/counts (as sub-ports), and live status (`Idle`, `Streaming`, `Waiting Approval`, `Error`).
   - **Unconfigured Warning Badge:** When `agents.model` is `NULL` (including right after deleting a `Model → Agent` edge), displays a prominent **"Unconfigured: needs LLM model"** warning badge and blocks workflow execution with a clear pre-flight validation message.
   - **Workflow/Team Node Overrides:** Inside any Workflow or Team node wrapper, users can toggle **Override Base Agent Settings** to customize `model_id`, `temperature`, `max_tokens`, `system_prompt`, `output_type`, and `output_schema` strictly for that node instance (`node.data.overrides`) without mutating the shared base `agents` record.
7. **`team` Node:**
   - Can act as a **Container / Group Node** in Architecture view (holding member Agent nodes and designating the `starting agent`) OR a **Collapsed Executable Unit** in multi-team Workflows (`In: Team Input` → `Out: Team Output`).
   - Inspector displays `workflow_type`, `entry_agent`, member ordering, and **`output_contract`** (`last_message`, `entry_agent_final`, `structured_json`).
8. **`if_else` Node:**
   - Placed between any two executable nodes (`Agent → If-Else → Agent`, `Team → If-Else → Team`, `Retriever → If-Else → Agent`, etc.).
   - Configurable ordered branches (`case_1`, `case_2`, ..., plus mandatory fallback `else` handle).
   - **Condition Evaluator Types:**
     - `json_path`: Evaluates JSON path & operator (`eq`, `neq`, `gt`, `lt`, `contains`, `exists`) against parsed JSON output (e.g., `$.status == "APPROVED"` or `$.score >= 8`).
     - `regex`: Tests pattern + flags against text output.
     - `keyword`: Case-insensitive substring/token match.
     - `numeric_compare`: Compares numeric values or `$iteration` / `$nodes.<id>.length`.
     - `llm_rubric`: Evaluates a natural-language rubric using a selected LLM model when deterministic checks aren't enough.
   - **Loop Safety Configuration:** Any `If-Else` node (or back-edge) participating in a cycle requires `max_iterations` (default `3`, configurable `1..20`). Once `iteration >= max_iterations`, loop-back edges are blocked and execution forces the `else` / exit branch (or completes gracefully with a structured summary).
9. **`start` Trigger Node:** Defines entry input prompt and optional typed `input_schema` variables for reusable workflows.

### 5.2 Edge Deletion & Mutation Safeguards
1. **Deleting `Agent → Team` Membership Edge when Agent is `entry_agent`:**
   - The canvas intercepts the deletion and opens an immediate **Reassign Starting Agent** prompt listing the remaining team members (or allows reassigning `entry_agent` to another member before committing the removal in a single atomic `PATCH /api/teams/:id` transaction). If it is the last agent on an `orchestrator`/`router` team, explains that a new entry agent must be added or the team deleted.
2. **Deleting `Model → Agent` Edge:**
   - Persists `agents.model = NULL` (allowed by SQLite schema) or clears `node.data.overrides.model_id`.
   - Immediately attaches the **"Unconfigured: needs LLM model"** warning badge to that Agent node and highlights it in pre-flight validation.
3. **Deleting `Provider → Model` Edge:**
   - Because `models.provider` is `NOT NULL`, removing a model from a provider either reassigns it to another provider node or prompts confirmation to delete the orphaned model (blocked if an Agent still references it via `ON DELETE RESTRICT`).

---

## 6. Visual Workflow Execution Engine & Loop State

### 6.1 Execution Graph Runner (`WorkflowEngine.runWorkflow`)
When a `session` runs a saved `workflow` (`workflows.graph_json`):
1. **Pre-flight Validation:** Verify every reachable `Agent` node (and every member of reachable `Team` nodes) has an effective `llm` model (base or override), every loop has a valid `max_iterations`, and `If-Else` nodes have valid branch configs.
2. **Execution Context & Loop State (`WorkflowExecutionState`):**
   Maintains state across hops and iterations:
   ```ts
   {
     runId: string,
     initialPrompt: string,
     iteration: number,            // Current loop counter for active cycle
     maxIterations: number,
     lastOutput: string,           // Output of the immediately preceding node
     lastJson?: unknown,           // Parsed JSON if upstream emitted valid JSON
     historySummary: Array<{       // Compact bounded trace of prior steps/iterations
       step: number,
       nodeId: string,
       nodeLabel: string,
       iteration: number,
       summary: string
     }>,
     nodes: Record<string, { output: string; json?: unknown; status: string }>,
     vars: Record<string, unknown>
   }
   ```
   - Exposed in Handlebars templates as `{{workflow.iteration}}`, `{{workflow.lastOutput}}`, `{{workflow.historySummary}}`, and `{{nodes.<id>.output}}`, preventing exponential prompt bloat across loop iterations.
3. **Node Execution Dispatch:**
   - **`agent` node:** Merges base `agents` config with `node.data.overrides`, binds any attached `knowledge_retriever` / `memory` semantic recall results into context, and runs `invokeAgent`.
   - **`team` node:** Executes the Team's internal workflow (`orchestrator`, `sequential`, `router`, or `custom_dag`) receiving the upstream payload as its prompt, and normalizes its output strictly according to `teams.output_contract` (`last_message`, `entry_agent_final`, or validated `structured_json`) before forwarding down `Out: Team Output`.
   - **`knowledge_retriever` node:** Embeds the incoming query via the wired `Embedder` model, searches `vec_kb_chunks` (plus FTS/lexical in `hybrid` mode), applies the wired `Ranker` model if connected, and emits formatted context chunks.
   - **`if_else` node:** Evaluates `case_1..case_N` in order against `{ lastOutput, lastJson, iteration, vars }` and routes along the first matching handle (or `else`), enforcing `iteration < max_iterations` on any back-edge.
4. **Tool-Call Loops vs. Graph Loops:**
   - Inside any `agent` node or `orchestrator` team, dynamic peer calls via `message_to` / `delegate_to` remain governed by `max_delegation_depth` and exempt from the 30s leaf-tool timeout (`skipTimeout = true`).
   - Canvas loops between two `Agent` nodes or two `Team` nodes are governed by `max_iterations` on the loop/branch and aborted cleanly on **Stop Generation**.

### 6.2 Vector Indexing & Reranking Pipeline (`sqlite-vec`)
- **`BaseLlmAdapter` Extension:**
  - `embed(provider, model, texts: string[]): Promise<number[][]>` (supports OpenAI `/embeddings`, Google `embedContent`, Ollama `/api/embed`, and deterministic hash-vector `Fake LLM` embeddings for tests).
  - `rerank?(provider, model, query: string, documents: string[]): Promise<Array<{ index: number; score: number }>>` (supports Cohere/Jina/OpenAI-compatible rerank endpoints, LLM-score fallback for `fake`/custom endpoints).
- **Chunking & Indexing Service:** Splits KB `articles` and `media_uploads` (Markdown/Text/PDF) into overlapping chunks in `kb_chunks`, writes vectors into `vec_kb_chunks`, and indexes `agents_memories` rows into `vec_agent_memories` when an Agent's Memory Store has an `Embedder` attached.

---

## 7. API & SSE Contract Extensions

### 7.1 New REST Endpoints
- **Workflows:**
  - `GET /api/workflows` (`?search=&is_reusable=&is_template=`)
  - `POST /api/workflows` (creates & validates graph structure)
  - `GET /api/workflows/:id`
  - `PATCH /api/workflows/:id` (saves graph changes + bumps `version`)
  - `DELETE /api/workflows/:id`
  - `POST /api/workflows/:id/clone` (duplicate reusable template/workflow)
  - `POST /api/workflows/:id/validate` (server-side pre-flight check: missing models, disconnected ports, unbounded cycles)
- **Memory Configs & Vector Reindexing:**
  - `GET /api/agents/:id/memory-config`, `PUT /api/agents/:id/memory-config`
  - `POST /api/kb/reindex`, `POST /api/memories/reindex`
  - `POST /api/kb/search` (semantic + reranked test query endpoint)
- **Canvas Sync Helpers (Atomic Wiring):**
  - `POST /api/canvas/sync-binding` / `DELETE /api/canvas/sync-binding` (or transactional updates via existing `/api/agents/:id`, `/api/teams/:id`, `/api/models/:id` endpoints when modifying shared entities from Architecture Mode)

### 7.2 New SSE Events for Live Canvas Overlay
In addition to existing v1 SSE events (`run_started`, `agent_handoff`, `reasoning_delta`, `token`, `tool_call`, `approval_required`, `tool_result`, `usage`, `error`, `done`):
- `node_started`: `{ workflowNodeId, nodeType, label, iteration }`
- `node_completed`: `{ workflowNodeId, status, durationMs, outputPreview }`
- `edge_traversed`: `{ edgeId, sourceNodeId, targetNodeId, handleId, condition }`
- `loop_iteration`: `{ loopKey, iteration, maxIterations }`

---

## 8. Visual Studio UI/UX Specification

1. **Left Sidebar Navigation Updates:**
   - Add **Workflows** (`LIST` + **Visual Studio Canvas** editor) under *Orchestration* right alongside **Sessions**, **Teams**, **Agents**, and **Memories**.
   - Keep dedicated `LIST` / `CREATE` / `UPDATE` CRUD pages intact so users can work either in fast structured tables/forms or on the drag-and-drop React Flow canvas.
2. **React Flow Canvas Workspace:**
   - **Left Node Palette:** Draggable node library grouped by *Infrastructure* (`Provider`, `LLM Model`, `Embedder`, `Ranker`), *Capabilities* (`Tool`, `Memory Store`, `Knowledge Retriever`), *Orchestration* (`Start Trigger`, `Agent`, `Team`), and *Logic* (`If-Else Branch`). Users can either drag a **New** node (opens quick-create or creates inline) or drag an **Existing** entity from the searchable catalog onto the canvas.
   - **Top Canvas Toolbar:** Workflow title, Save / Save as Reusable Template, Auto-Layout (`dagre`), Layer Filter (`All` | `Architecture` | `Execution Flow`), Validate Graph, Test Run / Open Session Drawer, and Export/Import JSON.
   - **Right Inspector Drawer:** Context-sensitive form for the selected node or edge:
     - For `Agent` nodes: Toggle **"Use Node Overrides"** vs. **"Edit Base Agent"**, inspect warning badges if `model` is missing.
     - For `Team` nodes: Configure `workflow_type`, `entry_agent`, and **`output_contract`**.
     - For `If-Else` nodes: Add/reorder named cases (`case_1`, `case_2`, ...), set condition evaluators, and set `max_iterations`.
   - **Inline Canvas Approvals & Run Drawer:** Users can run a test prompt directly inside the canvas; active nodes highlight, edges animate, iteration counters update live, and any `approval_required` tool call surfaces Approve/Reject + note controls directly on the paused Agent/Team node as well as in the Session Chat view.

---

## 9. Testing & Verification Plan (`tests/`)

All new v2 features must be covered in `tests/` using Vitest, Supertest, and the deterministic `Fake LLM` provider:
1. **`tests/db/v2-schema-workflows.test.ts`**:
   - `agents_memory_configs` 1:1 uniqueness & embedder/reranker type triggers.
   - `workflows` CRUD, `sessions` targeting `workflow` vs `team`, `kb_chunks` + `sqlite-vec` indexing & search.
2. **`tests/engine/workflow-canvas-runner.test.ts`**:
   - Executing a saved multi-team `workflow` (`Team A → If-Else → Team B`).
   - Evaluating `If-Else` (`json_path`, `regex`, `keyword`, `numeric_compare`, `llm_rubric`) with named output handles.
   - Bounded **Agent ↔ Agent** and **Team ↔ Team** loops honoring `max_iterations` and structured iteration context (`iteration`, `lastOutput`, `historySummary`).
   - Node-level overrides (`model`, `temperature`, `system_prompt`) overriding the base Agent without mutating `agents` in SQLite.
   - Knowledge/Vector Retriever + Memory semantic recall using Fake embeddings & reranker.
3. **`tests/api/workflows-routes.test.ts`**:
   - CRUD + clone + `/validate` pre-flight check (catching unconfigured `model = NULL` agents and missing loop caps).
   - SSE execution emitting `node_started`, `edge_traversed`, `loop_iteration`, and `node_completed`.
4. **Frontend / Integration Sanity**:
   - Connection validation rules (`isValidConnection`), starting-agent reassignment guard when deleting `Agent → Team` edge, and unconfigured badge behavior when deleting `Model → Agent` edge.
