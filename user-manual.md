# agents-flows User Manual

Welcome to **agents-flows** — your workspace for designing, wiring, and running multi-agent teams and visual AI workflows. This guide covers every section of the app, including the n8n-style Visual Workflow Studio, hybrid vector Knowledge Base retrieval, real LLM providers, human-in-the-loop approvals, and terminal observability.

---

## 1. Getting Oriented

The workspace keeps navigation compact and distraction-free so your canvas and chat views have maximum vertical space:

- **Collapsible Left Navigation Sidebar**: Click the collapse icon (`PanelLeftClose`) at the top-right of the sidebar to shrink it into an icon-only rail (hover any icon for its tooltip), or expand it anytime. On mobile devices, tap the top-left menu button to open the drawer.
- **Workspace → Sessions**: Live chat workspace for running either **Teams** or saved **Visual Workflows**, viewing live trace paths, approving or rejecting tool calls, and stopping active runs.
- **Orchestration → Workflows**: The n8n-style **Visual Workflow Studio** (`@xyflow/react`) for building reusable multi-agent and multi-team workflows, viewing the full **Architecture Map**, and testing workflows in a floating chat popup.
- **Orchestration → Teams**: Group agents into `Orchestrator`, `Sequential`, `Router`, or `Custom DAG` teams and set each team's `Output Contract`.
- **Orchestration → Agents**: Configure Handlebars system prompts (with live preview), LLM models, sampling parameters, directed contacts, tools, skills, and MCP servers.
- **Orchestration → Memories**: Inspect stored per-agent memories and manage 1:1 Memory Store retention/vector settings.
- **Capabilities → Tools, Skills & MCPs**: Toggle tool approvals, author or import `SKILL.md` bundles, and connect external Model Context Protocol servers.
- **Infrastructure → Providers & Models**: Connect OpenAI, Anthropic, Google Gemini, Ollama, LM Studio, llama.cpp, or use the built-in `Fake LLM` (`fake-llm`, `fake-embedder`, `fake-reranker`).
- **Knowledge Base → Articles, Categories & Tags**: Manage markdown documentation, nested categories, tags, and file/URL imports (automatically chunkable into `sqlite-vec`).
- **System → Settings**: Configure web search providers, workflow loop/delegation limits, workspace root directory, and Dark/Light theme.

---

## 2. Quick Start: Try the Built-In Examples

Out of the box, **agents-flows** seeds **four real-world Teams**, **two Visual Workflow Templates**, and **five starter Sessions** backed by `fake-llm`, `fake-embedder`, and `fake-reranker`:

1. Open **Sessions** in the sidebar and click **Open Chat** on any starter session:
   - **Visual Flow: KB-Grounded Critique Loop** (*Visual Workflow*): Runs `Start Trigger` → `Knowledge Retriever` → `Solution Proposer` → `Technical Critique Agent` → `If-Else Gate` (loops back on `REVISION_NEEDED` up to 3 iterations, or exits to `Release Sign-Off`).
   - **Sprint Feature: API Rate Limiter & Audit Log** (*Software Company — Orchestrator*): `Engineering Manager` coordinates `Tech Architect`, `Backend Engineer`, `Frontend Engineer`, and `QA & Security Reviewer`.
   - **Draft & Critique: Production Incident Postmortem** (*Sequential with Critique Agent*): `Content Strategist` → `Critique Agent` → `Final Editor`.
   - **Ops Triage: Cloud Cost Spike & Outage Check** (*Router*): `Triage Router` routes directly to `Incident Commander`, `Financial Analyst`, or `Knowledge Librarian`.
   - **Proposal Gate: Zero-Downtime Auth Migration** (*Custom DAG with Critique Gate*): `Solution Proposer` → `Technical Critique Agent` branches to `Refiner & Hardener` (`REVISION_NEEDED`) or `Release Sign-Off` (`APPROVED`).
2. Or go to **Workflows**, click **Open Studio** on either seeded template (`KB-Grounded Critique & Refinement Loop` or `Software Delivery → Editorial Sign-Off (Team Chain)`), and click **Test Workflow** next to **Save** to run it directly on the canvas!
   - *Tip with Fake LLM*: Trigger any tool assigned to an agent by typing `/tool:<tool_name> <json_args>` (for example, `/tool:calculate {"expression":"120 * 1.25"}`).

---

## 3. Visual Workflow Studio (n8n-Style Canvas)

Open **Workflows** in the sidebar to see all saved workflows and starter templates, or choose:
- **New Workflow**: Start from a blank canvas with a `Start Trigger` node.
- **Open Studio**: Edit any saved workflow or starter template.
- **Architecture Map**: Auto-generate a visual map of your existing Providers, Models, Tools, Memory Stores, Agents, and Teams arranged cleanly with Dagre.

### 3.1 Workspace Controls & Collapsible Sidebars
- **Node Library (Left Panel)**: Searchable list of Flow/Logic nodes (`Start Trigger`, `If-Else Branch`, `Knowledge Retriever`), `Teams`, `Agents`, `Memory Stores`, `Tools`, `Models` (`llm` / `embedder` / `reranker`), and `Providers`. Drag any item onto the canvas or click it to insert at center, or click **+ New** to quick-create an entity. Click the collapse button in the header to shrink the library to a slim vertical rail.
- **Inspector Column (Right Panel)**: Select any node or edge to inspect and configure its properties, overrides, or conditions. Click its collapse button to fold it into a slim vertical rail when you want more canvas room.
- **Top Toolbar**:
  - Edit workflow title, toggle **Reusable**, and monitor version (`v1`, `v2`, ...) + `unsaved` indicator.
  - **Layer Switcher** (*All Layers* | *Execution Flow* | *Architecture*): Filter the canvas between structural wiring and runtime flow without losing any nodes or edges.
  - **Undo / Redo**, **Auto Layout** (`dagre` formatting), **Validate** (server-side pre-flight diagnostics), **Export / Import JSON**, **Save Copy**, **Save**, and **Test Workflow**.

### 3.2 Dual-Port Wiring Rules (Top/Bottom vs. Left/Right)
Every port clearly indicates what node types it accepts:
- **Top / Bottom Structural Sub-Ports** (dashed lines, sync directly with your saved database bindings):
  - `Provider` (`Out: Models`) → `Model / Embedder / Ranker` (`In: Provider [1]`)
  - `LLM Model` (`Out: Agents`) → `Agent` (`In: LLM Model [1]`)
  - `Tool` (`Out: Tool`) → `Agent` (`In: Tools [Many]`)
  - `Memory Store` (`Out: Memory`) → `Agent` (`In: Memory [1]`)
  - `Embedder` (`Out`) / `Ranker` (`Out`) → `Memory Store` or `Knowledge Retriever` (`In: Embedder [1]` / `In: Ranker [0..1]`)
  - `Agent` (`Out: Team Member`) → `Team` (`In: Agents [Many]`)
  - `Team` (`Out: Starting Agent`) → `Agent` (`In: Team Entry`)
- **Left / Right Execution Ports** (solid directed arrows):
  - Wire `Start Trigger → Agent / Team / Knowledge Retriever / If-Else` to build sequential chains, cross-team pipelines (`Team A → Team B`), or conditional branches.
  - Wire an `Agent`, `Team`, or `If-Else` case edge backward to an upstream `Agent` or `Team` to create a bounded loop (purple dashed animated edge showing `loop ≤ Nx`).

### 3.3 Per-Node Overrides, `If-Else` Branches & Safeguards
- **Per-Node Agent Overrides**: Select an `Agent` node and enable **Override Base Agent Settings** in the Inspector to customize its LLM model, temperature, or system prompt strictly inside that workflow without modifying the shared base Agent.
- **If-Else Branch Cases**: Select an `If-Else Branch` node to add ordered cases (`case_1`, `case_2`, ... plus mandatory fallback `else`). Each case supports:
  - `keyword` (substring match)
  - `json_path` (e.g. `$.status == "APPROVED"`)
  - `regex` (pattern test)
  - `numeric_compare` (e.g. `$iteration < 3` or numeric checks)
  - `llm_rubric` (natural-language judgment evaluated by a chosen LLM)
  - Configure **Max Loop Iterations (1–20)** so cyclic graphs always terminate safely.
- **Edge Deletion Safeguards**:
  - Deleting a **Model → Agent** edge sets that agent's base model to `NULL` and highlights it with an **Unconfigured: needs LLM model** badge until a model is rewired or overridden.
  - Deleting an **Agent → Team** membership edge for the team's starting agent opens the **Reassign Starting Agent** dialog so you can choose a new entry agent atomically.

### 3.4 Testing & Multi-Turn Chat (`Test Workflow` Floating Popup)
1. Click **Test Workflow** in the Studio toolbar (right beside **Save**) to open the floating **Test & Chat** window.
2. **Reposition & Hide**: Drag the window anywhere over the canvas using its header bar. Click the small **`X`** button in the top-right corner to hide it without losing your chat history, or click **Reset (`RotateCcw`)** to start a fresh session.
3. **Run & Converse**: Type a prompt (or click **Run Start Trigger Prompt** if your Start node has a default prompt) and press **Enter** (`Shift+Enter` for a newline). Unsaved canvas edits are saved automatically before running.
4. **Live Canvas & Inline Approvals**: As the workflow runs, active nodes highlight, edges animate, iteration counts update, and any `Require Approval` tool call renders inline **Approve / Reject** buttons (with an optional note field) directly inside the popup as well as on the node. Follow-up messages continue inside the same workflow session.

---

## 4. Connecting a Real LLM Provider

To switch from `Fake LLM` to OpenAI, Anthropic, Google Gemini, Ollama, LM Studio, or llama.cpp:

1. Go to **Providers**.
2. Click **Edit** on a provider (`Google`, `OpenAI`, `Anthropic`, `Ollama`) or **New Provider** for a custom OpenAI-compatible server.
3. Verify the **Base URL** and enter your **API Key** (leave empty for local Ollama/LM Studio/llama.cpp). Click **Save**.
4. Click **Fetch Models** on that provider row, check the models you want (`llm`, `embedder`, or `reranker`), and click **Import Selected**. Existing customized model specs are never overwritten on re-import.
5. Go to **Models** if you want to refine `context_size`, `is_reasoner`, `has_vision_capability`, or `trained_tool_calling` flags.
6. Assign your imported `llm` model on **Agents** (or directly by wiring a **Model → Agent** edge on the Visual Studio canvas).

---

## 5. Building & Customizing Agents

Open **Agents → New Agent** (or edit an existing agent):

- **Model**: Must be of type `llm` (embedders and rerankers are excluded automatically).
- **System Prompt (Handlebars)**: Dynamic placeholders render fresh on every turn:
  - `{{date}}` — Current ISO timestamp
  - `{{agent.name}}`, `{{agent.description}}`
  - `{{team.name}}`, `{{team.workflow_type}}`
  - `{{#each contacts}}...{{/each}}` — Direct contacts on the active team
  - `{{#each teamMembers}}...{{/each}}` — Other members of the active team
  - `{{#each skills}}...{{/each}}` — Assigned skills (summary metadata)
  - `{{#each tools}}...{{/each}}` — Available tools
  - `{{outputSchema}}` — JSON schema when `output_type = json`
  - `{{workflow.iteration}}`, `{{workflow.lastOutput}}`, `{{workflow.historySummary}}` — Available when running inside visual workflow loops
  - Use the **Live Preview** panel on the right to verify the rendered prompt before saving.
- **Output Format**: Choose `Text` or `JSON` (with JSON Schema validation when `JSON` is selected).
- **Contacts**: Directed contacts (`A → B` allows `A` to invoke `delegate_to` or `message_to` on `B`).

---

## 6. Teams & Output Contracts

Open **Teams → New Team**:

| Workflow Type | How Execution Flows | Best Used For |
| :--- | :--- | :--- |
| **Orchestrator** | `entry_agent` coordinates teammates via `delegate_to` / `message_to`. | Software engineering squads, research leads |
| **Sequential** | Assigned agents run in order (`Position 0 → 1 → 2…`), passing outputs forward. | Draft → Critique → Final Edit pipelines |
| **Router** | `entry_agent` classifies and transfers directly to one specialist via `route_to`. | Support/ops triage desks |
| **Custom DAG** | Executes directed edges with keyword/default branch rules in the Team DAG editor. | Team-internal review/refinement gates |

- **Team Output Contract**: Configure whether a Team returns `last_message`, `entry_agent_final`, or validated `structured_json` when chained into downstream Teams or `If-Else` nodes in the Visual Studio.

---

## 7. Running Sessions & Human-in-the-Loop Approvals

In **Sessions → New Session**, choose whether the session targets a **Team** or a saved **Visual Workflow**, then click **Open Chat**:

- **Live Trace Bar**: Displays active agent/node steps, handoffs, and loop iterations.
- **Reasoning Traces**: Expand **Reasoning Trace** inside assistant messages from reasoning-capable models.
- **Tool Approvals**: Tools marked `Require Approval` (`bash`, `update_file`, `replace_in_file`, `create_subagent`, or write SQL in `knowledge_sql`) pause before running:
  1. Inspect the tool name, caller, and exact arguments.
  2. Optionally add a **User Note** (sent directly back to the agent).
  3. Click **Approve & Execute** or **Reject**.
- **Stop Generation**: Aborts active LLM streams, pending approvals, and nested sub-runs immediately.

---

## 8. Tools, Skills, and MCP Servers

### Tools
- Visit **Tools** (or select a `Tool` node in the Visual Studio) to enable/disable tools or toggle human approval per tool.
- Orchestration tools (`message_to`, `delegate_to`, `remind_me`) wait for nested agent conversations without being cut off by the leaf-tool timeout.

### Skills
- Visit **Skills** to author a skill in Markdown, **Import from URL** (raw `SKILL.md`), or **Upload `.md` / `.zip`** (supports `SKILL.md` plus `scripts/` and `references/`).
- Agents receive only Tier-1 summaries in their prompt and load full instructions on demand via `use_skill` (or run scripts via `run_skill_script`).

### MCP Servers
- Visit **MCPs → New MCP Server** to connect external tools over `stdio`, `streamable_http`, or `sse`.
- Click **Test & Sync Tools** to cache discovered tools and restrict per-agent `allowed_tools` when attaching the MCP to an agent.

---

## 9. Knowledge Base, Vector RAG & Agent Memories

### Knowledge Base & Hybrid Retrieval (`sqlite-vec`)
- Manage nested **Categories** (cycle & branch-uniqueness protected), **Tags**, and **Articles** (manual Markdown editor, **Import from URL**, or **Upload File**).
- Wire a **Knowledge Retriever** node in the Visual Studio to an **Embedder** (and optional **Ranker**), choose `hybrid`, `vector`, or `lexical` search mode, click **Reindex Knowledge Base** in the Inspector to chunk and index all articles into `sqlite-vec`, and test live queries before running your workflow.
- Agents with `knowledge_sql` can also query `categories`, `tags`, `articles`, and `articles_tags` directly via SQL (writes pause for approval).

### Agent Memory Stores (`agents_memory_configs` & `agents_memories`)
- Each agent has at most **1 Memory Store** (`persistent`, `session_buffer`, or `hybrid` retention mode, configurable `top_k`, and `auto_recall`), optionally linked to an **Embedder** and **Ranker** for semantic recall.
- Agents with `remind_me` delegate memory operations to the protected system `memories_agent`, strictly scoped to the requesting agent.
- Visit **Memories** to browse, filter, edit, or delete stored agent memories anytime.

---

## 10. Settings & Terminal Logs

In **Settings**, configure:
- **Web Search Provider (`search_web`)**: `DuckDuckGo` (zero-config default), `Brave`, `Tavily`, `Serper`, or `SearXNG`.
- **Execution Guards**: `Max Tool Steps / Run` (`25`), `Max Delegation Depth` (`5`), and `Leaf Tool Timeout (ms)` (`30000`).
- **Workspace Root Directory**: Confines file and shell tools inside the specified path.
- **Appearance**: Switch between **Dark** (default) and **Light** themes.

Watch your terminal during `npm run dev` or `npm start` for real-time structured logs covering HTTP requests, runs (`[RUN]`), visual workflow nodes/loops (`[WORKFLOW]`), agent turns (`[AGENT]`), LLM usage (`[LLM]`), tool executions (`[TOOL]`), approvals (`[APPROVAL]`), vector indexing (`[VECTOR]`), and handoffs (`[HANDOFF]`).
