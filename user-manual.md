# agents-flows User Manual

Welcome to **agents-flows** — your workspace for building, connecting, and running multi-agent AI teams. This guide walks through every screen in the application and explains how to configure real LLM providers, test the pre-built teams, approve sensitive tool calls, and organize your knowledge base.

---

## 1. Getting Oriented

When you open **agents-flows**, the left sidebar gives you direct access to every resource:

- **Sessions**: Live chat workspace to run agent teams, view reasoning traces, approve or reject tool calls, and stop active runs.
- **Teams**: Group agents into one of four workflow patterns (`Orchestrator`, `Sequential`, `Router`, or `Custom DAG`).
- **Agents**: Configure system prompts (with live Handlebars preview), sampling parameters, LLM models, contacts, tools, skills, and MCP servers.
- **Providers & Models**: Connect OpenAI, Anthropic, Google Gemini, Ollama, LM Studio, llama.cpp, or use the built-in `Fake LLM` for testing.
- **Tools, Skills & MCPs**: Toggle tool approvals, upload or write reusable `SKILL.md` bundles, and connect external Model Context Protocol servers.
- **Knowledge Base & Memories**: Manage company articles, hierarchical categories, tags, and inspect what individual agents remember.
- **Settings**: Configure web search APIs, workflow execution guards, workspace root directory, and Dark/Light theme.

---

## 2. Quick Start: Try the Built-In Examples

Out of the box, **agents-flows** comes with **four real-world teams** and pre-created starter sessions backed by `fake-llm`:

1. Open **Sessions** in the sidebar.
2. Click **Open Chat** on any starter session:
   - **Sprint Feature: API Rate Limiter & Audit Log** (*Software Company — Orchestrator*): Lead `Engineering Manager` collaborates with `Tech Architect`, `Backend Engineer`, `Frontend Engineer`, and `QA & Security Reviewer`.
   - **Draft & Critique: Production Incident Postmortem** (*Sequential with Critique Agent*): `Content Strategist` writes a draft → `Critique Agent` audits it → `Final Editor` produces the polished document.
   - **Ops Triage: Cloud Cost Spike & Outage Check** (*Router*): `Triage Router` routes your request directly to `Incident Commander`, `Financial Analyst`, or `Knowledge Librarian`.
   - **Proposal Gate: Zero-Downtime Auth Migration** (*Custom DAG with Critique Gate*): `Solution Proposer` → `Technical Critique Agent` branches to `Refiner & Hardener` (`REVISION_NEEDED`) or `Release Sign-Off` (`APPROVED`).
3. Type a message and press **Enter** to run!
   - *Tip with Fake LLM*: You can trigger any tool assigned to the entry agent by typing `/tool:<tool_name> <json_args>` — for example: `/tool:calculate {"expression":"120 * 1.25"}`.

---

## 3. Connecting a Real LLM Provider

To switch from `Fake LLM` to OpenAI, Anthropic, Google Gemini, Ollama, LM Studio, or llama.cpp:

1. Go to **Providers**.
2. Click **Edit** on a provider (e.g., `Google`, `OpenAI`, `Anthropic`, `Ollama`) or click **New Provider** for a custom OpenAI-compatible endpoint.
3. Verify the **Base URL** and paste your **API Key** (leave empty for local Ollama/LM Studio/llama.cpp). Click **Save**.
4. Click **Fetch Models** on that provider row.
5. Check the models you want to use in the preview modal and click **Import Selected**.
   - Existing model specs you customized earlier are never overwritten on re-import.
6. Go to **Models** if you want to adjust a model's `context_size`, `is_reasoner`, `has_vision_capability`, or `trained_tool_calling` flags.
7. Go to **Agents**, edit the agents you want to run, select your imported `llm` model, and save.

---

## 4. Building & Customizing Agents

Open **Agents → New Agent** (or edit an existing agent):

- **Model**: Must be a model of type `llm` (embedders and rerankers are automatically filtered out).
- **System Prompt (Handlebars)**: Use dynamic placeholders that render fresh on every turn:
  - `{{date}}` — Current ISO timestamp
  - `{{agent.name}}`, `{{agent.description}}`
  - `{{team.name}}`, `{{team.workflow_type}}`
  - `{{#each contacts}}...{{/each}}` — Direct contacts on the active team
  - `{{#each teamMembers}}...{{/each}}` — Other members of the active team
  - `{{#each skills}}...{{/each}}` — Assigned skills (summary metadata)
  - `{{#each tools}}...{{/each}}` — Available tools
  - `{{outputSchema}}` — JSON schema when `output_type = json`
  - Use the **Live Preview** panel on the right to verify the rendered prompt before saving.
- **Output Format**: Choose `Text` or `JSON` (when `JSON` is selected, provide a valid JSON Schema in `output_schema`).
- **Contacts**: Select which teammate agents this agent may call via `delegate_to` or `message_to`. Contacts are directed (`A → B` does not automatically grant `B → A` unless checked on `B` too).
- **Tools, Skills & MCPs**: Assign only the capabilities the agent needs.

---

## 5. Choosing a Team Workflow Type

Open **Teams → New Team**:

| Workflow Type | How Execution Flows | Best Used For |
| :--- | :--- | :--- |
| **Orchestrator** | `entry_agent` receives the prompt, coordinates teammates via `delegate_to` / `message_to`, and delivers the final answer. | Software squads, research managers, complex multi-step tasks |
| **Sequential** | Every assigned agent runs in order (`Position 0 → 1 → 2…`), passing its output to the next agent. | Draft → Critique → Final Edit pipelines |
| **Router** | `entry_agent` inspects the prompt and calls `route_to` to hand off directly to the best specialist. | Support/ops triage desks, multi-domain front doors |
| **Custom DAG** | Runs nodes and directed edges defined in the visual **DAG Workflow Editor**. Edges match keywords in a node's output (e.g., `REVISION_NEEDED`, `APPROVED`) or fall back to `default`. | Conditional quality gates, review/refinement branches |

---

## 6. Running Sessions & Human-in-the-Loop Approvals

Inside a **Session** chat view:

- **Live Trace Bar**: Displays the active agent and the chain of handoffs and tool calls (`Engineering Manager → delegate_to → Tech Architect`).
- **Reasoning Traces**: Expand **Reasoning Trace** inside any assistant card to inspect thinking output from reasoning models.
- **Tool Approvals**: Tools marked `Require Approval` (such as `bash`, `update_file`, `replace_in_file`, `create_subagent`, or write queries in `knowledge_sql`) pause execution before running:
  1. Review the tool name, calling agent, and exact arguments shown in the card.
  2. Optionally enter a **User Note** (for example: *"Approved, use 100 req/min instead"* or *"Rejected, check config.ts first"*).
  3. Click **Approve & Execute** or **Reject**. Your note is sent back directly to the calling agent so it adapts smoothly.
- **Stop Generation**: Click **Stop Generation** at any time to abort active LLM streams, pending approvals, and sub-agent calls immediately.

---

## 7. Tools, Skills, and MCP Servers

### Tools
- Visit **Tools** to enable/disable built-in or custom tools and toggle whether each tool requires human approval before executing.
- Note: Orchestration tools (`message_to`, `delegate_to`, `remind_me`) wait for full nested agent conversations and are not cut off by the leaf-tool timeout.

### Skills
- Visit **Skills** to create a skill directly, **Import from URL** (raw `SKILL.md`), or **Upload `.md` / `.zip`** (supports `SKILL.md` plus `scripts/` and `references/`).
- Agents see only the skill's name and description in their system prompt, and load full instructions on demand via `use_skill` (or execute scripts via `run_skill_script`).

### MCP Servers
- Visit **MCPs → New MCP Server** to connect external tools:
  - **stdio**: Local CLI command + args + env vars (e.g., `npx -y @modelcontextprotocol/server-filesystem /path`)
  - **streamable_http** / **sse**: Remote MCP URL + optional HTTP headers
- Click **Test & Sync Tools** to connect, verify health, and cache the server's tool list.
- When assigning an MCP server to an agent, you can restrict which specific tools from that MCP the agent can access.

---

## 8. Knowledge Base & Agent Memories

### Knowledge Base
- Manage **Categories** (supports nested trees while preventing duplicate names or loops within a branch), **Tags**, and **Articles**.
- Use **Import from URL** to convert any public webpage into a clean Markdown article, or **Upload File** (`.md` / `.txt` files auto-create searchable articles).
- Agents with the `knowledge_sql` tool can query `categories`, `tags`, `articles`, and `articles_tags` directly with SQL (writes pause for approval).

### Memories
- Agents with `remind_me` delegate memory operations to the protected system `memories_agent`, which uses `add_memory`, `search_memories`, `update_memory`, and `delete_memory` strictly scoped to the requesting agent.
- Visit **Memories** to browse, filter by agent/category/tag, edit, or delete stored agent memories at any time.

---

## 9. Settings & Terminal Logs

In **Settings**, you can configure:
- **Web Search Provider (`search_web`)**: Choose `DuckDuckGo` (zero-config default), `Brave`, `Tavily`, `Serper`, or `SearXNG`.
- **Execution Guards**:
  - `Max Tool Steps / Run` (default `25`)
  - `Max Delegation Depth` (default `5`)
  - `Leaf Tool Timeout (ms)` (default `30000`, applies to shell, file, web, and MCP calls)
- **Workspace Root Directory**: Confines file and shell tools inside the specified folder.
- **Appearance**: Switch between **Dark** (default) and **Light** themes.

While running locally (`npm run dev` or `npm start`), watch your terminal for real-time structured logs covering HTTP requests, workflow runs (`[RUN]`), agent invocations (`[AGENT]`), LLM token/tool counts (`[LLM]`), tool executions (`[TOOL]`), approvals (`[APPROVAL]`), and agent handoffs (`[HANDOFF]`).
