import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { Knex } from 'knex';
import type { AppPaths } from '../config/env.ts';
import { logger, truncateLog } from '../config/logger.ts';
import { DEFAULT_ENGINE_LIMITS } from '../db/seed.ts';
import type { DiscoveredMcpTool, McpManager } from '../mcps/manager.ts';
import { getLlmAdapter } from '../providers/index.ts';
import type {
  CompatibleWith,
  LlmChatMessage,
  LlmToolDefinition,
  ModelConfig,
  ProviderConfig,
  ToolCallPayload,
} from '../providers/types.ts';
import { searchAgentMemoriesSemantic, searchKnowledgeBase } from '../services/vectorIndex.ts';
import type { BaseTool } from '../tools/BaseTool.ts';
import type { ToolRegistry } from '../tools/registry.ts';
import { evaluateIfElseCases, tryParseJsonFromOutput, type IfElseCaseConfig } from './ifElseEvaluator.ts';
import { renderSystemPrompt, type PromptTemplateContext } from './promptRenderer.ts';
import type { RunBroker } from './sseBroker.ts';

export interface EngineLimits {
  max_tool_steps: number;
  max_delegation_depth: number;
  tool_timeout_ms: number;
}

interface DagConfig {
  nodes: Array<{ id: string; agentId: number }>;
  edges: Array<{ from: string; to: string; condition?: string }>;
}

export interface AgentNodeOverrides {
  model_id?: number | null;
  temperature?: number | null;
  max_tokens?: number | null;
  system_prompt?: string | null;
  output_type?: 'text' | 'json' | null;
  output_schema?: string | null;
  tool_ids?: number[] | null;
}

export interface WorkflowGraphNode {
  id: string;
  type:
    | 'start'
    | 'agent'
    | 'team'
    | 'if_else'
    | 'knowledge_retriever'
    | 'provider'
    | 'model'
    | 'tool'
    | 'memory';
  position?: { x: number; y: number };
  data: Record<string, any>;
}

export interface WorkflowGraphEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  data?: {
    edgeKind?: 'structural' | 'execution';
    isLoopBack?: boolean;
    maxIterations?: number;
    label?: string;
  };
}

export interface WorkflowGraph {
  schemaVersion?: number;
  viewport?: { x: number; y: number; zoom: number };
  nodes: WorkflowGraphNode[];
  edges: WorkflowGraphEdge[];
}

export interface WorkflowValidationIssue {
  nodeId?: string;
  edgeId?: string;
  code: string;
  message: string;
}

export interface WorkflowValidationResult {
  valid: boolean;
  errors: WorkflowValidationIssue[];
  warnings: WorkflowValidationIssue[];
}

export interface WorkflowExecutionState {
  runId: string;
  initialPrompt: string;
  iteration: number;
  maxIterations: number;
  lastOutput: string;
  lastJson?: unknown;
  historySummary: Array<{
    step: number;
    nodeId: string;
    nodeLabel: string;
    iteration: number;
    summary: string;
  }>;
  nodes: Record<string, { output: string; json?: unknown; status: string }>;
  vars: Record<string, unknown>;
}

interface AvailableToolEntry {
  kind: 'native' | 'mcp' | 'router';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  requireApproval: boolean;
  nativeTool?: BaseTool;
  mcpId?: number;
  mcpToolName?: string;
}

const STRUCTURAL_TARGET_HANDLES = new Set([
  'in_provider',
  'in_model',
  'in_tools',
  'in_memory',
  'in_embedder',
  'in_reranker',
  'in_agents',
  'in_entry_agent',
]);

function isExecutionEdge(edge: WorkflowGraphEdge): boolean {
  if (edge.data?.edgeKind === 'structural') return false;
  if (edge.data?.edgeKind === 'execution') return true;
  if (edge.targetHandle && STRUCTURAL_TARGET_HANDLES.has(edge.targetHandle)) return false;
  if (edge.sourceHandle === 'struct_out') return false;
  return true;
}

function applyAgentOverrides(agent: Record<string, any>, overrides?: AgentNodeOverrides | null): Record<string, any> {
  if (!overrides) return agent;
  const merged = { ...agent };
  if (overrides.model_id !== undefined && overrides.model_id !== null) merged.model = overrides.model_id;
  if (overrides.temperature !== undefined && overrides.temperature !== null) merged.temperature = overrides.temperature;
  if (overrides.max_tokens !== undefined && overrides.max_tokens !== null) merged.max_tokens = overrides.max_tokens;
  if (overrides.system_prompt !== undefined && overrides.system_prompt !== null) merged.system_prompt = overrides.system_prompt;
  if (overrides.output_type !== undefined && overrides.output_type !== null) merged.output_type = overrides.output_type;
  if (overrides.output_schema !== undefined && overrides.output_schema !== null) merged.output_schema = overrides.output_schema;
  return merged;
}

export class WorkflowEngine {
  private readonly db: Knex;
  private readonly rawDb: Database.Database | null;
  private readonly paths: AppPaths;
  private readonly toolRegistry: ToolRegistry;
  private readonly mcpManager: McpManager;
  private readonly broker: RunBroker;

  constructor(
    db: Knex,
    paths: AppPaths,
    toolRegistry: ToolRegistry,
    mcpManager: McpManager,
    broker: RunBroker,
    rawDb: Database.Database | null = null,
  ) {
    this.db = db;
    this.rawDb = rawDb;
    this.paths = paths;
    this.toolRegistry = toolRegistry;
    this.mcpManager = mcpManager;
    this.broker = broker;
  }

  private async getEngineLimits(): Promise<EngineLimits> {
    const row = await this.db('settings').where({ key: 'engine_limits' }).first();
    if (!row) return DEFAULT_ENGINE_LIMITS;
    try {
      return { ...DEFAULT_ENGINE_LIMITS, ...JSON.parse(row.value) };
    } catch {
      return DEFAULT_ENGINE_LIMITS;
    }
  }

  private async getWorkspaceRoot(): Promise<string> {
    const row = await this.db('settings').where({ key: 'workspace_root' }).first();
    if (!row) return this.paths.rootDir;
    try {
      const parsed = JSON.parse(row.value) as { path?: string };
      return parsed.path || this.paths.rootDir;
    } catch {
      return this.paths.rootDir;
    }
  }

  private async resolveModelAndProvider(agent: Record<string, any>): Promise<{ model: ModelConfig; provider: ProviderConfig }> {
    let modelId = agent.model as number | null;
    if (!modelId && agent.is_system) {
      const fallback = await this.db('models').where({ type: 'llm' }).orderBy('id', 'asc').first();
      modelId = fallback?.id ?? null;
    }
    if (!modelId) {
      throw new Error(`Agent "${agent.name}" has no LLM model assigned. Please configure an LLM model first.`);
    }
    const model = (await this.db('models').where({ id: modelId }).first()) as ModelConfig | undefined;
    if (!model) {
      throw new Error(`Assigned model ID ${modelId} for agent "${agent.name}" does not exist.`);
    }
    if (model.type !== 'llm') {
      throw new Error(`Agent "${agent.name}" model "${model.name}" has type "${model.type}", expected "llm".`);
    }
    const provider = (await this.db('providers').where({ id: model.provider }).first()) as ProviderConfig | undefined;
    if (!provider) {
      throw new Error(`Provider ID ${model.provider} not found for model "${model.name}".`);
    }
    return { model, provider };
  }

  private async buildAvailableTools(
    agent: Record<string, any>,
    extraRouterTool?: AvailableToolEntry,
    overrideToolIds?: number[] | null,
  ): Promise<Map<string, AvailableToolEntry>> {
    const map = new Map<string, AvailableToolEntry>();

    const dbTools = overrideToolIds
      ? await this.db('tools').whereIn('id', overrideToolIds).andWhere('is_enabled', 1).select('*')
      : await this.db('agents_tools')
          .join('tools', 'agents_tools.tool', 'tools.id')
          .where('agents_tools.agent', agent.id)
          .andWhere('tools.is_enabled', 1)
          .select('tools.*');

    for (const row of dbTools) {
      const impl = this.toolRegistry.getTool(row.name);
      if (!impl) continue;
      map.set(row.name, {
        kind: 'native',
        name: row.name,
        description: row.description,
        parameters: JSON.parse(row.inputs_schema_json || '{}'),
        requireApproval: Boolean(row.require_approval),
        nativeTool: impl,
      });
    }

    const assignedSkills = await this.db('agents_skills')
      .join('skills', 'agents_skills.skill', 'skills.id')
      .where('agents_skills.agent', agent.id)
      .select('skills.*');

    if (assignedSkills.length > 0) {
      const useSkillRow = await this.db('tools').where({ name: 'use_skill', is_enabled: 1 }).first();
      const useSkillImpl = this.toolRegistry.getTool('use_skill');
      if (useSkillRow && useSkillImpl && !map.has('use_skill')) {
        map.set('use_skill', {
          kind: 'native',
          name: 'use_skill',
          description: useSkillRow.description,
          parameters: JSON.parse(useSkillRow.inputs_schema_json || '{}'),
          requireApproval: Boolean(useSkillRow.require_approval),
          nativeTool: useSkillImpl,
        });
      }

      if (assignedSkills.some((s: any) => s.has_scripts)) {
        const runScriptRow = await this.db('tools').where({ name: 'run_skill_script', is_enabled: 1 }).first();
        const runScriptImpl = this.toolRegistry.getTool('run_skill_script');
        if (runScriptRow && runScriptImpl && !map.has('run_skill_script')) {
          map.set('run_skill_script', {
            kind: 'native',
            name: 'run_skill_script',
            description: runScriptRow.description,
            parameters: JSON.parse(runScriptRow.inputs_schema_json || '{}'),
            requireApproval: Boolean(runScriptRow.require_approval),
            nativeTool: runScriptImpl,
          });
        }
      }
    }

    const assignedMcps = await this.db('agents_mcps')
      .join('mcps', 'agents_mcps.mcp', 'mcps.id')
      .where('agents_mcps.agent', agent.id)
      .andWhere('mcps.is_enabled', 1)
      .select('mcps.*', 'agents_mcps.allowed_tools');

    for (const mcp of assignedMcps) {
      let toolsList: DiscoveredMcpTool[] = [];
      try {
        toolsList = JSON.parse(mcp.cached_tools || '[]') as DiscoveredMcpTool[];
        if (toolsList.length === 0) {
          toolsList = await this.mcpManager.testAndSyncTools(mcp.id);
        }
      } catch {
        continue;
      }

      const allowedSet: Set<string> | null = mcp.allowed_tools
        ? new Set(JSON.parse(mcp.allowed_tools) as string[])
        : null;

      for (const mt of toolsList) {
        if (allowedSet && !allowedSet.has(mt.name)) continue;
        const namespaced = `mcp__${mcp.name}__${mt.name}`;
        map.set(namespaced, {
          kind: 'mcp',
          name: namespaced,
          description: mt.description || `MCP tool ${mt.name} from ${mcp.name}`,
          parameters: mt.inputSchema || { type: 'object', properties: {} },
          requireApproval: Boolean(mcp.require_approval),
          mcpId: mcp.id,
          mcpToolName: mt.name,
        });
      }
    }

    if (extraRouterTool) {
      map.set(extraRouterTool.name, extraRouterTool);
    }

    return map;
  }

  private async runWithTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      promise.then(
        (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        },
      );
    });
  }

  private async recallSemanticMemoriesText(agentId: number, query: string): Promise<string> {
    const cfg = await this.db('agents_memory_configs').where({ agent: agentId }).first();
    if (!cfg || !cfg.auto_recall) return '';
    if (this.rawDb) {
      try {
        const recalled = await searchAgentMemoriesSemantic(this.db, this.rawDb, {
          agentId,
          query,
          embedderModelId: cfg.embedder_model ?? null,
          rerankerModelId: cfg.reranker_model ?? null,
          topK: cfg.top_k || 5,
        });
        if (recalled.length === 0) return '';
        return recalled.map((r) => `- (${r.category || 'general'}) ${r.memory}`).join('\n');
      } catch {
        return '';
      }
    }
    const rows = await this.db('agents_memories')
      .where({ agent: agentId })
      .orderBy('updated_at', 'desc')
      .limit(cfg.top_k || 5);
    if (rows.length === 0) return '';
    return rows.map((r: any) => `- (${r.category || 'general'}) ${r.memory}`).join('\n');
  }

  private async invokeAgent(params: {
    sessionId: number;
    team: Record<string, any>;
    agent: Record<string, any>;
    prompt?: string;
    invocationId: string;
    isRootConversation: boolean;
    parentMessageId: number | null;
    calledBy: string | null;
    memoryOwnerId: number;
    delegationDepth: number;
    limits: EngineLimits;
    workspaceRoot: string;
    signal: AbortSignal;
    extraRouterTool?: AvailableToolEntry;
    onRouterSelected?: (targetAgentName: string) => void;
    overrideToolIds?: number[] | null;
    workflowNodeId?: string | null;
    loopIteration?: number | null;
    workflowPromptCtx?: PromptTemplateContext['workflow'];
    nodesPromptCtx?: PromptTemplateContext['nodes'];
  }): Promise<string> {
    if (params.signal.aborted) {
      throw new Error('Execution aborted');
    }
    if (params.delegationDepth > params.limits.max_delegation_depth) {
      throw new Error(`Maximum delegation depth (${params.limits.max_delegation_depth}) exceeded.`);
    }

    const { model, provider } = await this.resolveModelAndProvider(params.agent);
    const adapter = getLlmAdapter(provider.compatible_with as CompatibleWith);
    const toolMap = await this.buildAvailableTools(params.agent, params.extraRouterTool, params.overrideToolIds);
    logger.info(
      'AGENT',
      `Invoking "${params.agent.name}" (session=#${params.sessionId}, depth=${params.delegationDepth}, model=${provider.name}/${model.name}, tools=${toolMap.size})`,
    );

    const contacts =
      params.team.id > 0
        ? await this.db('agent_contacts')
            .join('agents', 'agent_contacts.contact', 'agents.id')
            .join('teams_agents', 'agents.id', 'teams_agents.agent')
            .where('agent_contacts.agent', params.agent.id)
            .andWhere('teams_agents.team', params.team.id)
            .select('agents.name', 'agents.description')
        : await this.db('agent_contacts')
            .join('agents', 'agent_contacts.contact', 'agents.id')
            .where('agent_contacts.agent', params.agent.id)
            .select('agents.name', 'agents.description');

    const teamMembers =
      params.team.id > 0
        ? await this.db('teams_agents')
            .join('agents', 'teams_agents.agent', 'agents.id')
            .where('teams_agents.team', params.team.id)
            .andWhereNot('agents.id', params.agent.id)
            .orderBy('teams_agents.position', 'asc')
            .select('agents.name', 'agents.description')
        : [];

    const skills = await this.db('agents_skills')
      .join('skills', 'agents_skills.skill', 'skills.id')
      .where('agents_skills.agent', params.agent.id)
      .select('skills.name', 'skills.description', 'skills.has_scripts');

    let systemPrompt = renderSystemPrompt(params.agent.system_prompt || '', {
      date: new Date().toISOString(),
      agent: {
        id: params.agent.id,
        name: params.agent.name,
        description: params.agent.description,
      },
      team: {
        id: params.team.id,
        name: params.team.name,
        description: params.team.description,
        workflow_type: params.team.workflow_type,
      },
      contacts,
      teamMembers,
      skills: skills.map((s: any) => ({
        name: s.name,
        description: s.description,
        has_scripts: Boolean(s.has_scripts),
      })),
      tools: [...toolMap.values()].map((t) => ({ name: t.name, description: t.description })),
      outputSchema: params.agent.output_schema ?? null,
      workflow: params.workflowPromptCtx,
      nodes: params.nodesPromptCtx,
    });

    if (params.prompt) {
      const recalledBlock = await this.recallSemanticMemoriesText(params.memoryOwnerId, params.prompt);
      if (recalledBlock) {
        systemPrompt = `${systemPrompt}\n\n[Recalled Agent Memories]\n${recalledBlock}`.trim();
      }
    }

    if (params.prompt && !params.isRootConversation) {
      await this.db('messages').insert({
        session: params.sessionId,
        invocation_id: params.invocationId,
        parent_message_id: params.parentMessageId,
        agent_id: params.agent.id,
        role: 'user',
        name: params.calledBy || 'user',
        called_by: params.calledBy,
        content: params.prompt,
        status: 'completed',
        workflow_node_id: params.workflowNodeId ?? null,
        loop_iteration: params.loopIteration ?? null,
      });
    }

    const llmTools: LlmToolDefinition[] = [...toolMap.values()].map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));

    let finalAnswer = '';
    let steps = 0;

    while (steps < params.limits.max_tool_steps) {
      if (params.signal.aborted) throw new Error('Execution aborted');
      steps++;

      const historyRows = params.isRootConversation
        ? await this.db('messages')
            .where({ session: params.sessionId })
            .whereNull('parent_message_id')
            .orderBy('id', 'asc')
        : await this.db('messages')
            .where({ session: params.sessionId, invocation_id: params.invocationId })
            .orderBy('id', 'asc');

      const llmMessages: LlmChatMessage[] = historyRows.map((r: any) => ({
        role: r.role,
        content: r.content,
        name: r.name,
        tool_call_id: r.tool_call_id || undefined,
        tool_calls: r.tool_calls ? (JSON.parse(r.tool_calls) as ToolCallPayload[]) : undefined,
      }));

      const [assistantMsgId] = await this.db('messages').insert({
        session: params.sessionId,
        invocation_id: params.invocationId,
        parent_message_id: params.parentMessageId,
        agent_id: params.agent.id,
        role: 'assistant',
        name: params.agent.name,
        called_by: params.calledBy,
        content: '',
        reasoning: null,
        status: 'streaming',
        workflow_node_id: params.workflowNodeId ?? null,
        loop_iteration: params.loopIteration ?? null,
      });

      let contentAcc = '';
      let reasoningAcc = '';
      let emittedToolCalls: ToolCallPayload[] = [];
      let promptTokens = 0;
      let completionTokens = 0;
      const llmStart = Date.now();

      try {
        logger.info('LLM', `Streaming "${params.agent.name}" step ${steps} via ${provider.name}/${model.name} (history=${llmMessages.length})`);
        const stream = adapter.streamChat(
          {
            provider,
            model,
            systemPrompt,
            messages: llmMessages,
            tools: llmTools,
            params: {
              temperature: Number(params.agent.temperature ?? 0.5),
              max_tokens: params.agent.max_tokens ?? null,
              top_p: params.agent.top_p ?? null,
              top_k: params.agent.top_k ?? null,
              min_p: params.agent.min_p ?? null,
              repeat_penalty: params.agent.repeat_penalty ?? null,
              presence_penalty: params.agent.presence_penalty ?? null,
              output_type: params.agent.output_type || 'text',
              output_schema: params.agent.output_schema ?? null,
            },
          },
          params.signal,
        );

        for await (const ev of stream) {
          if (params.signal.aborted) break;
          if (ev.type === 'reasoning_delta') {
            reasoningAcc += ev.delta;
            this.broker.emit(params.sessionId, 'reasoning_delta', {
              messageId: assistantMsgId,
              agentName: params.agent.name,
              workflowNodeId: params.workflowNodeId ?? null,
              delta: ev.delta,
            });
          } else if (ev.type === 'content_delta') {
            contentAcc += ev.delta;
            this.broker.emit(params.sessionId, 'token', {
              messageId: assistantMsgId,
              agentName: params.agent.name,
              workflowNodeId: params.workflowNodeId ?? null,
              delta: ev.delta,
            });
          } else if (ev.type === 'tool_calls') {
            emittedToolCalls = ev.toolCalls;
          } else if (ev.type === 'usage') {
            promptTokens = ev.promptTokens;
            completionTokens = ev.completionTokens;
            this.broker.emit(params.sessionId, 'usage', {
              messageId: assistantMsgId,
              promptTokens,
              completionTokens,
            });
          }
        }
      } catch (err: any) {
        logger.error('LLM', `"${params.agent.name}" failed on step ${steps}`, err);
        await this.db('messages').where({ id: assistantMsgId }).update({
          content: contentAcc || `Error: ${err.message}`,
          reasoning: reasoningAcc || null,
          status: 'error',
        });
        throw err;
      }

      const llmMs = Date.now() - llmStart;
      logger.info(
        'LLM',
        `Done "${params.agent.name}" step ${steps} (${llmMs}ms, tokens=${promptTokens}/${completionTokens}, toolCalls=${emittedToolCalls.map((t) => t.name).join(', ') || 'none'})`,
      );

      await this.db('messages').where({ id: assistantMsgId }).update({
        content: contentAcc || null,
        reasoning: reasoningAcc || null,
        tool_calls: emittedToolCalls.length > 0 ? JSON.stringify(emittedToolCalls) : null,
        prompt_tokens: promptTokens || null,
        completion_tokens: completionTokens || null,
        status: 'completed',
      });

      if (emittedToolCalls.length === 0) {
        finalAnswer = contentAcc;
        break;
      }

      let routed = false;
      for (const tc of emittedToolCalls) {
        if (params.signal.aborted) throw new Error('Execution aborted');
        logger.info('TOOL', `"${params.agent.name}" -> ${tc.name}`, { args: tc.arguments });

        this.broker.emit(params.sessionId, 'tool_call', {
          messageId: assistantMsgId,
          toolCallId: tc.id,
          toolName: tc.name,
          arguments: tc.arguments,
          calledBy: params.agent.name,
          workflowNodeId: params.workflowNodeId ?? null,
        });

        const toolEntry = toolMap.get(tc.name);
        if (!toolEntry) {
          const availableList = [...toolMap.keys()].join(', ') || '(none)';
          const msgContent = `Tool "${tc.name}" is not available to you. Do not invent tools. Your available tools are: ${availableList}`;
          const [toolMsgId] = await this.db('messages').insert({
            session: params.sessionId,
            invocation_id: params.invocationId,
            parent_message_id: params.parentMessageId,
            agent_id: params.agent.id,
            role: 'tool',
            name: tc.name,
            called_by: params.agent.name,
            tool_call_id: tc.id,
            content: msgContent,
            status: 'error',
            workflow_node_id: params.workflowNodeId ?? null,
            loop_iteration: params.loopIteration ?? null,
          });
          this.broker.emit(params.sessionId, 'tool_result', {
            messageId: toolMsgId,
            toolCallId: tc.id,
            toolName: tc.name,
            status: 'error',
            content: msgContent,
            approvalNote: null,
            workflowNodeId: params.workflowNodeId ?? null,
          });
          continue;
        }

        if (toolEntry.kind === 'router' && params.onRouterSelected) {
          const target = String(tc.arguments?.agent || '');
          const [toolMsgId] = await this.db('messages').insert({
            session: params.sessionId,
            invocation_id: params.invocationId,
            parent_message_id: params.parentMessageId,
            agent_id: params.agent.id,
            role: 'tool',
            name: tc.name,
            called_by: params.agent.name,
            tool_call_id: tc.id,
            content: `Routed to ${target}`,
            status: 'completed',
            workflow_node_id: params.workflowNodeId ?? null,
            loop_iteration: params.loopIteration ?? null,
          });
          this.broker.emit(params.sessionId, 'tool_result', {
            messageId: toolMsgId,
            toolCallId: tc.id,
            toolName: tc.name,
            status: 'completed',
            content: `Routed to ${target}`,
            approvalNote: null,
            workflowNodeId: params.workflowNodeId ?? null,
          });
          params.onRouterSelected(target);
          routed = true;
          break;
        }

        let parsedInput: any = tc.arguments;
        if (toolEntry.kind === 'native' && toolEntry.nativeTool) {
          const parsed = toolEntry.nativeTool.inputsSchema.safeParse(tc.arguments);
          if (!parsed.success) {
            const errDetails = parsed.error.issues
              .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
              .join('; ');
            const msgContent = `Invalid inputs for tool "${tc.name}": ${errDetails}. Expected schema: ${JSON.stringify(toolEntry.parameters)}`;
            const [toolMsgId] = await this.db('messages').insert({
              session: params.sessionId,
              invocation_id: params.invocationId,
              parent_message_id: params.parentMessageId,
              agent_id: params.agent.id,
              role: 'tool',
              name: tc.name,
              called_by: params.agent.name,
              tool_call_id: tc.id,
              content: msgContent,
              status: 'error',
              workflow_node_id: params.workflowNodeId ?? null,
              loop_iteration: params.loopIteration ?? null,
            });
            this.broker.emit(params.sessionId, 'tool_result', {
              messageId: toolMsgId,
              toolCallId: tc.id,
              toolName: tc.name,
              status: 'error',
              content: msgContent,
              approvalNote: null,
              workflowNodeId: params.workflowNodeId ?? null,
            });
            continue;
          }
          parsedInput = parsed.data;
        }

        const needsApproval =
          toolEntry.requireApproval ||
          Boolean(toolEntry.nativeTool?.requiresApprovalForInput(parsedInput));

        const [toolMsgId] = await this.db('messages').insert({
          session: params.sessionId,
          invocation_id: params.invocationId,
          parent_message_id: params.parentMessageId,
          agent_id: params.agent.id,
          role: 'tool',
          name: tc.name,
          called_by: params.agent.name,
          tool_call_id: tc.id,
          content: null,
          status: needsApproval ? 'pending_approval' : 'streaming',
          workflow_node_id: params.workflowNodeId ?? null,
          loop_iteration: params.loopIteration ?? null,
        });

        let approvalNote: string | null = null;
        if (needsApproval) {
          logger.info('APPROVAL', `Waiting for user approval on tool "${tc.name}" (msg #${toolMsgId}) called by "${params.agent.name}"`);
          this.broker.emit(params.sessionId, 'approval_required', {
            messageId: toolMsgId,
            toolCallId: tc.id,
            toolName: tc.name,
            arguments: tc.arguments,
            calledBy: params.agent.name,
            workflowNodeId: params.workflowNodeId ?? null,
          });

          const decision = await this.broker.waitForApproval(params.sessionId, toolMsgId, params.signal);
          approvalNote = decision.note?.trim() || null;

          if (!decision.approved) {
            const rejectedContent = approvalNote
              ? `Tool execution rejected by user. User note: ${approvalNote}`
              : 'Tool execution rejected by user.';
            await this.db('messages').where({ id: toolMsgId }).update({
              status: 'rejected',
              approval_note: approvalNote,
              content: rejectedContent,
            });
            this.broker.emit(params.sessionId, 'tool_result', {
              messageId: toolMsgId,
              toolCallId: tc.id,
              toolName: tc.name,
              status: 'rejected',
              content: rejectedContent,
              approvalNote,
              workflowNodeId: params.workflowNodeId ?? null,
            });
            continue;
          }

          await this.db('messages').where({ id: toolMsgId }).update({
            status: 'approved',
            approval_note: approvalNote,
          });
        }

        let resultText = '';
        let finalStatus: 'completed' | 'error' = 'completed';
        const toolStart = Date.now();
        try {
          if (toolEntry.kind === 'native' && toolEntry.nativeTool) {
            const toolCtx = {
              db: this.db,
              paths: this.paths,
              workspaceRoot: params.workspaceRoot,
              sessionId: params.sessionId,
              teamId: params.team.id,
              callerAgent: {
                id: params.agent.id,
                name: params.agent.name,
                model: params.agent.model ?? null,
              },
              memoryOwnerId: params.memoryOwnerId,
              delegationDepth: params.delegationDepth,
              maxDelegationDepth: params.limits.max_delegation_depth,
              invocationId: params.invocationId,
              parentMessageId: toolMsgId,
              signal: params.signal,
              invokeAgent: async ({ targetAgentName, prompt: subPrompt, memoryOwnerId, bypassTeamCheck }: {
                targetAgentName: string;
                prompt: string;
                memoryOwnerId?: number;
                bypassTeamCheck?: boolean;
              }) => {
                const targetAgent = await this.db('agents')
                  .whereRaw('LOWER(name) = LOWER(?)', [targetAgentName.trim()])
                  .first();
                if (!targetAgent) {
                  throw new Error(`Target agent "${targetAgentName}" does not exist.`);
                }

                if (!bypassTeamCheck && params.team.id > 0) {
                  const isContact = await this.db('agent_contacts')
                    .where({ agent: params.agent.id, contact: targetAgent.id })
                    .first();
                  if (!isContact) {
                    throw new Error(
                      `Agent "${targetAgentName}" is not in "${params.agent.name}" contacts.`,
                    );
                  }
                  const inTeam = await this.db('teams_agents')
                    .where({ team: params.team.id, agent: targetAgent.id })
                    .first();
                  if (!inTeam) {
                    throw new Error(
                      `Agent "${targetAgentName}" is not a member of team "${params.team.name}".`,
                    );
                  }
                }

                const subInvocationId = crypto.randomUUID();
                logger.info('HANDOFF', `"${params.agent.name}" -> "${targetAgent.name}" (${tc.name})`);
                this.broker.emit(params.sessionId, 'agent_handoff', {
                  fromAgent: params.agent.name,
                  toAgent: targetAgent.name,
                  reason: tc.name,
                  invocationId: subInvocationId,
                });

                return this.invokeAgent({
                  sessionId: params.sessionId,
                  team: params.team,
                  agent: targetAgent,
                  prompt: subPrompt,
                  invocationId: subInvocationId,
                  isRootConversation: false,
                  parentMessageId: toolMsgId,
                  calledBy: params.agent.name,
                  memoryOwnerId: memoryOwnerId ?? targetAgent.id,
                  delegationDepth: params.delegationDepth + 1,
                  limits: params.limits,
                  workspaceRoot: params.workspaceRoot,
                  signal: params.signal,
                  workflowNodeId: params.workflowNodeId,
                  loopIteration: params.loopIteration,
                });
              },
            };

            const execPromise = toolEntry.nativeTool.execute(parsedInput, toolCtx);
            resultText = toolEntry.nativeTool.skipTimeout
              ? await execPromise
              : await this.runWithTimeout(execPromise, params.limits.tool_timeout_ms, `Tool ${tc.name}`);
          } else if (toolEntry.kind === 'mcp' && toolEntry.mcpId && toolEntry.mcpToolName) {
            resultText = await this.runWithTimeout(
              this.mcpManager.callTool(toolEntry.mcpId, toolEntry.mcpToolName, parsedInput || {}),
              params.limits.tool_timeout_ms,
              `MCP tool ${tc.name}`,
            );
          }
        } catch (err: any) {
          finalStatus = 'error';
          resultText = `Tool error: ${err.message || String(err)}`;
          logger.error('TOOL', `"${tc.name}" failed for "${params.agent.name}"`, err);
        }

        if (approvalNote) {
          resultText = `${resultText}\n\n[User note: ${approvalNote}]`;
        }

        logger.info('TOOL', `"${tc.name}" ${finalStatus} (${Date.now() - toolStart}ms): ${truncateLog(resultText, 120)}`);

        await this.db('messages').where({ id: toolMsgId }).update({
          status: finalStatus,
          content: resultText,
        });
        this.broker.emit(params.sessionId, 'tool_result', {
          messageId: toolMsgId,
          toolCallId: tc.id,
          toolName: tc.name,
          status: finalStatus,
          content: resultText,
          approvalNote,
          workflowNodeId: params.workflowNodeId ?? null,
        });
      }

      if (routed) {
        break;
      }
    }

    if (steps >= params.limits.max_tool_steps && !finalAnswer) {
      throw new Error(`Maximum tool steps (${params.limits.max_tool_steps}) reached without final response.`);
    }

    return finalAnswer;
  }

  private async executeTeamInternal(params: {
    sessionId: number;
    team: Record<string, any>;
    teamAgents: Record<string, any>[];
    prompt: string;
    runId: string;
    isRootConversation: boolean;
    limits: EngineLimits;
    workspaceRoot: string;
    signal: AbortSignal;
    workflowNodeId?: string | null;
    loopIteration?: number | null;
  }): Promise<string> {
    const entryAgent = params.teamAgents.find((a) => a.id === params.team.entry_agent) || params.teamAgents[0];
    let output = '';
    let entryAgentFinal = '';

    if (params.team.workflow_type === 'orchestrator') {
      output = await this.invokeAgent({
        sessionId: params.sessionId,
        team: params.team,
        agent: entryAgent,
        prompt: params.isRootConversation ? undefined : params.prompt,
        invocationId: params.runId,
        isRootConversation: params.isRootConversation,
        parentMessageId: null,
        calledBy: params.isRootConversation ? null : 'workflow',
        memoryOwnerId: entryAgent.id,
        delegationDepth: 0,
        limits: params.limits,
        workspaceRoot: params.workspaceRoot,
        signal: params.signal,
        workflowNodeId: params.workflowNodeId,
        loopIteration: params.loopIteration,
      });
      entryAgentFinal = output;
    } else if (params.team.workflow_type === 'sequential') {
      let currentInput = params.prompt;
      for (let i = 0; i < params.teamAgents.length; i++) {
        const stepAgent = params.teamAgents[i];
        const stepInvocationId = i === 0 ? params.runId : crypto.randomUUID();
        if (i > 0) {
          logger.info('HANDOFF', `"${params.teamAgents[i - 1].name}" -> "${stepAgent.name}" (sequential_step ${i + 1}/${params.teamAgents.length})`);
          this.broker.emit(params.sessionId, 'agent_handoff', {
            fromAgent: params.teamAgents[i - 1].name,
            toAgent: stepAgent.name,
            reason: 'sequential_step',
            invocationId: stepInvocationId,
          });
        }
        currentInput = await this.invokeAgent({
          sessionId: params.sessionId,
          team: params.team,
          agent: stepAgent,
          prompt:
            i === 0
              ? params.prompt
              : `Previous step (${params.teamAgents[i - 1].name}) output:\n${currentInput}\n\nOriginal request:\n${params.prompt}`,
          invocationId: stepInvocationId,
          isRootConversation: false,
          parentMessageId: null,
          calledBy: i === 0 ? 'user' : params.teamAgents[i - 1].name,
          memoryOwnerId: stepAgent.id,
          delegationDepth: 0,
          limits: params.limits,
          workspaceRoot: params.workspaceRoot,
          signal: params.signal,
          workflowNodeId: params.workflowNodeId,
          loopIteration: params.loopIteration,
        });
        if (stepAgent.id === entryAgent.id) {
          entryAgentFinal = currentInput;
        }
      }
      output = currentInput;
    } else if (params.team.workflow_type === 'router') {
      let selectedAgentName = '';
      const specialistsList = params.teamAgents
        .filter((a) => a.id !== entryAgent.id)
        .map((a) => `${a.name} (${a.description})`)
        .join('; ');
      const routerTool: AvailableToolEntry = {
        kind: 'router',
        name: 'route_to',
        description: specialistsList
          ? `Route the user request directly to the most suitable specialist agent in the team. Available specialists: ${specialistsList}`
          : 'Route the user request directly to the most suitable specialist agent in the team.',
        parameters: {
          type: 'object',
          properties: {
            agent: { type: 'string', description: 'Exact name of the specialist agent' },
            rationale: { type: 'string', description: 'Reason for routing' },
          },
          required: ['agent'],
        },
        requireApproval: false,
      };

      const routerResp = await this.invokeAgent({
        sessionId: params.sessionId,
        team: params.team,
        agent: entryAgent,
        prompt: params.isRootConversation ? undefined : params.prompt,
        invocationId: params.runId,
        isRootConversation: params.isRootConversation,
        parentMessageId: null,
        calledBy: params.isRootConversation ? null : 'workflow',
        memoryOwnerId: entryAgent.id,
        delegationDepth: 0,
        limits: params.limits,
        workspaceRoot: params.workspaceRoot,
        signal: params.signal,
        extraRouterTool: routerTool,
        onRouterSelected: (name) => {
          selectedAgentName = name;
        },
        workflowNodeId: params.workflowNodeId,
        loopIteration: params.loopIteration,
      });
      entryAgentFinal = routerResp;

      const specialist =
        params.teamAgents.find((a) => a.name.toLowerCase() === selectedAgentName.toLowerCase()) ||
        params.teamAgents.find((a) => a.id !== entryAgent.id);

      if (selectedAgentName && specialist) {
        const specialistInv = crypto.randomUUID();
        logger.info('HANDOFF', `"${entryAgent.name}" -> "${specialist.name}" (router_handoff)`);
        this.broker.emit(params.sessionId, 'agent_handoff', {
          fromAgent: entryAgent.name,
          toAgent: specialist.name,
          reason: 'router_handoff',
          invocationId: specialistInv,
        });
        output = await this.invokeAgent({
          sessionId: params.sessionId,
          team: params.team,
          agent: specialist,
          prompt: params.prompt,
          invocationId: specialistInv,
          isRootConversation: false,
          parentMessageId: null,
          calledBy: entryAgent.name,
          memoryOwnerId: specialist.id,
          delegationDepth: 1,
          limits: params.limits,
          workspaceRoot: params.workspaceRoot,
          signal: params.signal,
          workflowNodeId: params.workflowNodeId,
          loopIteration: params.loopIteration,
        });
      } else {
        output = routerResp;
      }
    } else if (params.team.workflow_type === 'custom_dag') {
      const dag = (params.team.workflow_config ? JSON.parse(params.team.workflow_config) : { nodes: [], edges: [] }) as DagConfig;
      const nodesMap = new Map(dag.nodes.map((n) => [n.id, n]));
      let currentNode = dag.nodes.find((n) => n.agentId === entryAgent.id) || dag.nodes[0];
      let hop = 0;
      let lastOutput = params.prompt;

      if (!currentNode) {
        output = await this.invokeAgent({
          sessionId: params.sessionId,
          team: params.team,
          agent: entryAgent,
          prompt: params.isRootConversation ? undefined : params.prompt,
          invocationId: params.runId,
          isRootConversation: params.isRootConversation,
          parentMessageId: null,
          calledBy: null,
          memoryOwnerId: entryAgent.id,
          delegationDepth: 0,
          limits: params.limits,
          workspaceRoot: params.workspaceRoot,
          signal: params.signal,
          workflowNodeId: params.workflowNodeId,
          loopIteration: params.loopIteration,
        });
        entryAgentFinal = output;
      } else {
        while (currentNode && hop < 15) {
          hop++;
          const nodeAgent = params.teamAgents.find((a) => a.id === currentNode!.agentId) || entryAgent;
          const nodeInv = hop === 1 ? params.runId : crypto.randomUUID();
          lastOutput = await this.invokeAgent({
            sessionId: params.sessionId,
            team: params.team,
            agent: nodeAgent,
            prompt:
              hop === 1
                ? params.prompt
                : `Previous node output:\n${lastOutput}\n\nOriginal request:\n${params.prompt}`,
            invocationId: nodeInv,
            isRootConversation: false,
            parentMessageId: null,
            calledBy: hop === 1 ? 'user' : 'dag_workflow',
            memoryOwnerId: nodeAgent.id,
            delegationDepth: 0,
            limits: params.limits,
            workspaceRoot: params.workspaceRoot,
            signal: params.signal,
            workflowNodeId: params.workflowNodeId,
            loopIteration: params.loopIteration,
          });
          if (nodeAgent.id === entryAgent.id) {
            entryAgentFinal = lastOutput;
          }

          const outEdges = dag.edges.filter((e) => e.from === currentNode!.id);
          const matchedEdge =
            outEdges.find((e) => e.condition && e.condition !== 'default' && lastOutput.toLowerCase().includes(e.condition.toLowerCase())) ||
            outEdges.find((e) => !e.condition || e.condition === 'default');

          if (!matchedEdge) break;
          const nextNode = nodesMap.get(matchedEdge.to);
          if (!nextNode) break;

          const nextAgent = params.teamAgents.find((a) => a.id === nextNode.agentId);
          if (nextAgent) {
            logger.info('HANDOFF', `"${nodeAgent.name}" -> "${nextAgent.name}" (dag condition="${matchedEdge.condition || 'default'}")`);
            this.broker.emit(params.sessionId, 'agent_handoff', {
              fromAgent: nodeAgent.name,
              toAgent: nextAgent.name,
              reason: matchedEdge.condition || 'dag_edge',
              invocationId: nodeInv,
            });
          }
          currentNode = nextNode;
        }
        output = lastOutput;
      }
    }

    // Apply Team Output Contract for cross-team composition
    const contract = params.team.output_contract || 'last_message';
    if (contract === 'entry_agent_final' && entryAgentFinal) {
      return entryAgentFinal;
    }
    if (contract === 'structured_json') {
      const parsed = tryParseJsonFromOutput(output);
      if (parsed !== undefined) {
        return JSON.stringify(parsed);
      }
      return JSON.stringify({ team: params.team.name, result: output });
    }
    return output;
  }

  async validateWorkflowGraph(graph: WorkflowGraph): Promise<WorkflowValidationResult> {
    const errors: WorkflowValidationIssue[] = [];
    const warnings: WorkflowValidationIssue[] = [];

    if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
      return {
        valid: false,
        errors: [{ code: 'INVALID_GRAPH', message: 'Workflow graph must contain nodes and edges arrays.' }],
        warnings: [],
      };
    }

    const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
    const execEdges = graph.edges.filter(isExecutionEdge);
    const startNodes = graph.nodes.filter((n) => n.type === 'start');

    if (startNodes.length === 0) {
      errors.push({ code: 'MISSING_START', message: 'Workflow requires at least one Start Trigger node.' });
    }

    // Check structural edges feeding into agents / retrievers
    for (const node of graph.nodes) {
      if (node.type === 'agent') {
        const agentId = Number(node.data?.agentId);
        const agent = agentId ? await this.db('agents').where({ id: agentId }).first() : null;
        if (!agent) {
          errors.push({ nodeId: node.id, code: 'MISSING_AGENT', message: `Agent node "${node.data?.label || node.id}" references a missing agent.` });
          continue;
        }
        const overrides = node.data?.overridesEnabled ? (node.data?.overrides as AgentNodeOverrides | undefined) : undefined;
        const modelEdge = graph.edges.find(
          (e) => e.target === node.id && e.targetHandle === 'in_model',
        );
        const wiredModelNode = modelEdge ? nodeMap.get(modelEdge.source) : undefined;
        const effectiveModelId =
          overrides?.model_id ??
          (wiredModelNode?.data?.modelId ? Number(wiredModelNode.data.modelId) : null) ??
          agent.model;

        if (!effectiveModelId) {
          errors.push({
            nodeId: node.id,
            code: 'UNCONFIGURED_MODEL',
            message: `Agent "${agent.name}" is unconfigured: needs an LLM model before running.`,
          });
        } else {
          const model = await this.db('models').where({ id: effectiveModelId }).first();
          if (!model || model.type !== 'llm') {
            errors.push({
              nodeId: node.id,
              code: 'INVALID_MODEL_TYPE',
              message: `Agent "${agent.name}" requires an LLM model (found ${model?.type || 'missing'}).`,
            });
          }
        }
      } else if (node.type === 'team') {
        const teamId = Number(node.data?.teamId);
        const team = teamId ? await this.db('teams').where({ id: teamId }).first() : null;
        if (!team) {
          errors.push({ nodeId: node.id, code: 'MISSING_TEAM', message: `Team node "${node.data?.label || node.id}" references a missing team.` });
          continue;
        }
        const members = await this.db('teams_agents')
          .join('agents', 'teams_agents.agent', 'agents.id')
          .where('teams_agents.team', team.id)
          .select('agents.*');
        if (members.length === 0) {
          errors.push({ nodeId: node.id, code: 'EMPTY_TEAM', message: `Team "${team.name}" has no member agents.` });
        }
        for (const m of members) {
          if (!m.model) {
            errors.push({
              nodeId: node.id,
              code: 'TEAM_MEMBER_UNCONFIGURED',
              message: `Team "${team.name}" member "${m.name}" has no LLM model assigned.`,
            });
          }
        }
      } else if (node.type === 'if_else') {
        const maxIter = Number(node.data?.maxIterations ?? 3);
        if (!Number.isFinite(maxIter) || maxIter < 1 || maxIter > 50) {
          errors.push({
            nodeId: node.id,
            code: 'INVALID_MAX_ITERATIONS',
            message: `If-Else node "${node.data?.label || node.id}" must have maxIterations between 1 and 50.`,
          });
        }
      } else if (node.type === 'knowledge_retriever') {
        const embEdge = graph.edges.find((e) => e.target === node.id && e.targetHandle === 'in_embedder');
        const embId = node.data?.embedderId || (embEdge ? nodeMap.get(embEdge.source)?.data?.modelId : null);
        if (!embId) {
          warnings.push({
            nodeId: node.id,
            code: 'NO_EMBEDDER_ATTACHED',
            message: `Knowledge Retriever "${node.data?.label || node.id}" has no Embedder attached; will fall back to default embedder or lexical search.`,
          });
        }
      }
    }

    // Cycle detection checking loop caps
    const adj = new Map<string, WorkflowGraphEdge[]>();
    for (const e of execEdges) {
      const list = adj.get(e.source) || [];
      list.push(e);
      adj.set(e.source, list);
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();
    const dfs = (id: string) => {
      visiting.add(id);
      for (const edge of adj.get(id) || []) {
        if (visiting.has(edge.target)) {
          const srcNode = nodeMap.get(edge.source);
          const hasCap =
            (srcNode?.type === 'if_else' && Number(srcNode.data?.maxIterations) >= 1) ||
            Number(edge.data?.maxIterations) >= 1;
          if (!hasCap) {
            warnings.push({
              edgeId: edge.id,
              code: 'IMPLICIT_LOOP_CAP',
              message: `Cycle edge "${edge.source} -> ${edge.target}" has no explicit maxIterations; engine will cap at 3 iterations.`,
            });
          }
        } else if (!visited.has(edge.target)) {
          dfs(edge.target);
        }
      }
      visiting.delete(id);
      visited.add(id);
    };
    for (const s of startNodes) {
      dfs(s.id);
    }

    return { valid: errors.length === 0, errors, warnings };
  }

  private async runWorkflow(params: {
    sessionId: number;
    workflow: Record<string, any>;
    userPrompt: string;
    runId: string;
    limits: EngineLimits;
    workspaceRoot: string;
    signal: AbortSignal;
  }): Promise<string> {
    const graph = JSON.parse(params.workflow.graph_json || '{"nodes":[],"edges":[]}') as WorkflowGraph;
    const validation = await this.validateWorkflowGraph(graph);
    if (!validation.valid) {
      throw new Error(validation.errors.map((e) => e.message).join(' | '));
    }

    const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
    const execEdges = graph.edges.filter(isExecutionEdge);
    const startNode = graph.nodes.find((n) => n.type === 'start') || graph.nodes[0];
    if (!startNode) {
      throw new Error(`Workflow "${params.workflow.name}" contains no runnable nodes.`);
    }

    const state: WorkflowExecutionState = {
      runId: params.runId,
      initialPrompt: params.userPrompt,
      iteration: 1,
      maxIterations: 1,
      lastOutput: params.userPrompt,
      lastJson: tryParseJsonFromOutput(params.userPrompt),
      historySummary: [],
      nodes: {},
      vars: {},
    };

    const visitCounts = new Map<string, number>();
    let stepCounter = 0;
    const maxTotalSteps = 40;
    let currentNode: WorkflowGraphNode | undefined = startNode;

    while (currentNode && stepCounter < maxTotalSteps) {
      if (params.signal.aborted) throw new Error('Execution aborted');
      stepCounter++;

      const nodeId = currentNode.id;
      const nodeLabel = currentNode.data?.label || currentNode.type;
      const nodeVisit = (visitCounts.get(nodeId) || 0) + 1;
      visitCounts.set(nodeId, nodeVisit);
      state.iteration = nodeVisit;

      const nodeStart = Date.now();
      this.broker.emit(params.sessionId, 'node_started', {
        workflowNodeId: nodeId,
        nodeType: currentNode.type,
        label: nodeLabel,
        iteration: nodeVisit,
      });
      logger.info('WORKFLOW', `Node "${nodeLabel}" (${currentNode.type}, id=${nodeId}) iter=${nodeVisit} started`);

      let nextHandle: string | null = null;
      let nodeOutput = state.lastOutput;

      if (currentNode.type === 'start') {
        nodeOutput = params.userPrompt || currentNode.data?.defaultPrompt || '';
        state.nodes[nodeId] = { output: nodeOutput, status: 'completed' };
      } else if (currentNode.type === 'knowledge_retriever') {
        const embEdge = graph.edges.find((e) => e.target === nodeId && e.targetHandle === 'in_embedder');
        const rerEdge = graph.edges.find((e) => e.target === nodeId && e.targetHandle === 'in_reranker');
        const embedderId =
          currentNode.data?.embedderId ??
          (embEdge ? Number(nodeMap.get(embEdge.source)?.data?.modelId) || null : null);
        const rerankerId =
          currentNode.data?.rerankerId ??
          (rerEdge ? Number(nodeMap.get(rerEdge.source)?.data?.modelId) || null : null);

        const chunks = this.rawDb
          ? await searchKnowledgeBase(this.db, this.rawDb, {
              query: state.lastOutput || params.userPrompt,
              embedderModelId: embedderId,
              rerankerModelId: rerankerId,
              categoryIds: Array.isArray(currentNode.data?.categoryIds) ? currentNode.data.categoryIds : undefined,
              tagIds: Array.isArray(currentNode.data?.tagIds) ? currentNode.data.tagIds : undefined,
              topK: Number(currentNode.data?.topK ?? 5),
              minScore: Number(currentNode.data?.minScore ?? 0),
              mode: (currentNode.data?.searchMode as 'vector' | 'lexical' | 'hybrid') || 'hybrid',
            })
          : [];

        nodeOutput =
          chunks.length > 0
            ? `Retrieved Knowledge Context (${chunks.length} chunks):\n` +
              chunks
                .map(
                  (c, idx) =>
                    `[${idx + 1}] ${c.article_title}${c.category_name ? ` (${c.category_name})` : ''} [score=${c.score}]\n${c.content}`,
                )
                .join('\n\n')
            : `No matching Knowledge Base chunks found for "${truncateLog(state.lastOutput, 80)}".\n\nOriginal request:\n${params.userPrompt}`;

        // Persist a compact assistant trace message for visibility
        await this.db('messages').insert({
          session: params.sessionId,
          invocation_id: crypto.randomUUID(),
          parent_message_id: null,
          agent_id: null,
          role: 'assistant',
          name: `Retriever: ${nodeLabel}`,
          called_by: 'workflow',
          content: nodeOutput,
          status: 'completed',
          workflow_node_id: nodeId,
          loop_iteration: nodeVisit,
        });

        state.nodes[nodeId] = { output: nodeOutput, json: chunks, status: 'completed' };
      } else if (currentNode.type === 'agent') {
        const baseAgent = await this.db('agents').where({ id: Number(currentNode.data.agentId) }).first();
        if (!baseAgent) {
          throw new Error(`Agent ID ${currentNode.data.agentId} not found for node "${nodeLabel}".`);
        }

        const overrides: AgentNodeOverrides | null = currentNode.data?.overridesEnabled
          ? (currentNode.data.overrides as AgentNodeOverrides)
          : null;

        // Also check wired Model/Tool structural edges on this node
        const wiredModelEdge = graph.edges.find((e) => e.target === nodeId && e.targetHandle === 'in_model');
        const wiredModelId = wiredModelEdge ? Number(nodeMap.get(wiredModelEdge.source)?.data?.modelId) || null : null;
        const wiredToolEdges = graph.edges.filter((e) => e.target === nodeId && e.targetHandle === 'in_tools');
        const wiredToolIds = wiredToolEdges
          .map((e) => Number(nodeMap.get(e.source)?.data?.toolId))
          .filter((id) => Number.isFinite(id) && id > 0);

        const effectiveOverrides: AgentNodeOverrides = {
          ...(overrides || {}),
          ...(overrides?.model_id ? {} : wiredModelId ? { model_id: wiredModelId } : {}),
        };
        const effectiveAgent = applyAgentOverrides(baseAgent, effectiveOverrides);
        const toolIdsOverride =
          overrides?.tool_ids && overrides.tool_ids.length > 0
            ? overrides.tool_ids
            : wiredToolIds.length > 0
              ? wiredToolIds
              : null;

        const nodePrompt =
          stepCounter <= 2 && state.lastOutput === params.userPrompt
            ? params.userPrompt
            : `Upstream payload (iteration ${nodeVisit}):\n${state.lastOutput}\n\nOriginal request:\n${params.userPrompt}`;

        nodeOutput = await this.invokeAgent({
          sessionId: params.sessionId,
          team: {
            id: 0,
            name: params.workflow.name,
            description: params.workflow.description,
            workflow_type: 'workflow',
          },
          agent: effectiveAgent,
          prompt: nodePrompt,
          invocationId: crypto.randomUUID(),
          isRootConversation: false,
          parentMessageId: null,
          calledBy: 'workflow',
          memoryOwnerId: baseAgent.id,
          delegationDepth: 0,
          limits: params.limits,
          workspaceRoot: params.workspaceRoot,
          signal: params.signal,
          overrideToolIds: toolIdsOverride,
          workflowNodeId: nodeId,
          loopIteration: nodeVisit,
          workflowPromptCtx: {
            iteration: state.iteration,
            maxIterations: state.maxIterations,
            lastOutput: state.lastOutput,
            historySummary: state.historySummary,
          },
          nodesPromptCtx: state.nodes,
        });
        state.nodes[nodeId] = {
          output: nodeOutput,
          json: tryParseJsonFromOutput(nodeOutput),
          status: 'completed',
        };
      } else if (currentNode.type === 'team') {
        const team = await this.db('teams').where({ id: Number(currentNode.data.teamId) }).first();
        if (!team) {
          throw new Error(`Team ID ${currentNode.data.teamId} not found for node "${nodeLabel}".`);
        }
        const teamAgents = await this.db('teams_agents')
          .join('agents', 'teams_agents.agent', 'agents.id')
          .where('teams_agents.team', team.id)
          .orderBy('teams_agents.position', 'asc')
          .select('agents.*', 'teams_agents.position');

        if (teamAgents.length === 0) {
          throw new Error(`Team "${team.name}" has no member agents.`);
        }

        const teamPrompt =
          state.lastOutput === params.userPrompt
            ? params.userPrompt
            : `Upstream input (iteration ${nodeVisit}):\n${state.lastOutput}\n\nOriginal request:\n${params.userPrompt}`;

        nodeOutput = await this.executeTeamInternal({
          sessionId: params.sessionId,
          team,
          teamAgents,
          prompt: teamPrompt,
          runId: crypto.randomUUID(),
          isRootConversation: false,
          limits: params.limits,
          workspaceRoot: params.workspaceRoot,
          signal: params.signal,
          workflowNodeId: nodeId,
          loopIteration: nodeVisit,
        });
        state.nodes[nodeId] = {
          output: nodeOutput,
          json: tryParseJsonFromOutput(nodeOutput),
          status: 'completed',
        };
      } else if (currentNode.type === 'if_else') {
        const maxIter = Math.max(1, Number(currentNode.data?.maxIterations ?? 3));
        state.maxIterations = maxIter;
        const cases = (Array.isArray(currentNode.data?.cases) ? currentNode.data.cases : []) as IfElseCaseConfig[];
        const res = await evaluateIfElseCases(
          this.db,
          cases,
          {
            lastOutput: state.lastOutput,
            lastJson: state.lastJson,
            iteration: nodeVisit,
            nodes: state.nodes,
            vars: state.vars,
          },
          params.signal,
        );
        nextHandle = res.matchedHandle;

        // Enforce mandatory maxIterations cap on loop-back branches
        const candidateEdges = execEdges.filter((e) => e.source === nodeId);
        const chosenEdge =
          candidateEdges.find((e) => e.sourceHandle === nextHandle) ||
          candidateEdges.find((e) => e.sourceHandle === 'else') ||
          candidateEdges[0];

        if (chosenEdge) {
          const targetVisited = visitCounts.get(chosenEdge.target) || 0;
          const isBack = Boolean(chosenEdge.data?.isLoopBack) || targetVisited > 0;
          if (isBack && nodeVisit >= maxIter) {
            logger.warn('WORKFLOW', `Loop cap reached (${nodeVisit}/${maxIter}) at If-Else "${nodeLabel}"; forcing exit branch`);
            nextHandle = 'else';
          }
          if (isBack && nextHandle !== 'else') {
            this.broker.emit(params.sessionId, 'loop_iteration', {
              loopKey: `${nodeId}->${chosenEdge.target}`,
              iteration: nodeVisit,
              maxIterations: maxIter,
            });
          }
        }
        state.nodes[nodeId] = { output: state.lastOutput, status: 'completed' };
      }

      if (currentNode.type !== 'if_else') {
        state.lastOutput = nodeOutput;
        state.lastJson = tryParseJsonFromOutput(nodeOutput);
      }

      state.historySummary = [
        ...state.historySummary.slice(-9),
        {
          step: stepCounter,
          nodeId,
          nodeLabel,
          iteration: nodeVisit,
          summary: truncateLog(nodeOutput, 180),
        },
      ];

      this.broker.emit(params.sessionId, 'node_completed', {
        workflowNodeId: nodeId,
        status: 'completed',
        durationMs: Date.now() - nodeStart,
        outputPreview: truncateLog(nodeOutput, 180),
      });

      const outgoing = execEdges.filter((e) => e.source === nodeId);
      if (outgoing.length === 0) break;

      let chosenEdge: WorkflowGraphEdge | undefined;
      if (currentNode.type === 'if_else') {
        chosenEdge =
          outgoing.find((e) => e.sourceHandle === nextHandle) ||
          outgoing.find((e) => e.sourceHandle === 'else') ||
          (nextHandle === 'else' ? undefined : outgoing[0]);
      } else {
        chosenEdge = outgoing[0];
        if (chosenEdge) {
          const targetVisits = visitCounts.get(chosenEdge.target) || 0;
          const edgeMaxIter = Math.max(1, Number(chosenEdge.data?.maxIterations ?? 3));
          const isBack = Boolean(chosenEdge.data?.isLoopBack) || targetVisits > 0;
          if (isBack) {
            state.maxIterations = edgeMaxIter;
            if (targetVisits >= edgeMaxIter) {
              // Look for an alternate non-loop outgoing edge if one exists; otherwise end loop gracefully
              const exitEdge = outgoing.find((e) => (visitCounts.get(e.target) || 0) === 0 && !e.data?.isLoopBack);
              if (!exitEdge) {
                logger.info('WORKFLOW', `Bounded loop "${nodeId}->${chosenEdge.target}" completed ${targetVisits}/${edgeMaxIter} iterations.`);
                break;
              }
              chosenEdge = exitEdge;
            } else {
              this.broker.emit(params.sessionId, 'loop_iteration', {
                loopKey: `${nodeId}->${chosenEdge.target}`,
                iteration: targetVisits + 1,
                maxIterations: edgeMaxIter,
              });
            }
          }
        }
      }

      if (!chosenEdge) break;
      const nextNode = nodeMap.get(chosenEdge.target);
      if (!nextNode) break;

      this.broker.emit(params.sessionId, 'edge_traversed', {
        edgeId: chosenEdge.id,
        sourceNodeId: chosenEdge.source,
        targetNodeId: chosenEdge.target,
        handleId: chosenEdge.sourceHandle || 'exec_out',
        condition: nextHandle || chosenEdge.data?.label || null,
      });

      currentNode = nextNode;
    }

    return state.lastOutput;
  }

  async runSessionPrompt(sessionId: number, userPrompt: string): Promise<{ runId: string; output: string }> {
    const session = await this.db('sessions').where({ id: sessionId }).first();
    if (!session) throw new Error(`Session ${sessionId} not found.`);

    const runId = crypto.randomUUID();
    const abortController = this.broker.startRun(sessionId, runId);
    const limits = await this.getEngineLimits();
    const workspaceRoot = await this.getWorkspaceRoot();

    // Persist user prompt at root conversation scope
    await this.db('messages').insert({
      session: sessionId,
      invocation_id: runId,
      parent_message_id: null,
      agent_id: null,
      role: 'user',
      name: 'user',
      called_by: null,
      content: userPrompt,
      status: 'completed',
    });

    await this.db('sessions').where({ id: sessionId }).update({ updated_at: this.db.fn.now() });

    const runStart = Date.now();

    try {
      let output = '';

      if (session.workflow) {
        const workflow = await this.db('workflows').where({ id: session.workflow }).first();
        if (!workflow) throw new Error(`Workflow ${session.workflow} not found.`);

        logger.info(
          'RUN',
          `Started session=#${sessionId} workflow="${workflow.name}" prompt="${truncateLog(userPrompt, 100)}"`,
        );
        this.broker.emit(sessionId, 'run_started', {
          sessionId,
          runId,
          entryAgent: workflow.name,
          workflowId: workflow.id,
        });

        output = await this.runWorkflow({
          sessionId,
          workflow,
          userPrompt,
          runId,
          limits,
          workspaceRoot,
          signal: abortController.signal,
        });
      } else {
        const team = await this.db('teams').where({ id: session.team }).first();
        if (!team) throw new Error(`Team ${session.team} not found.`);

        const teamAgents = await this.db('teams_agents')
          .join('agents', 'teams_agents.agent', 'agents.id')
          .where('teams_agents.team', team.id)
          .orderBy('teams_agents.position', 'asc')
          .select('agents.*', 'teams_agents.position');

        if (teamAgents.length === 0) {
          throw new Error(`Team "${team.name}" has no agents assigned.`);
        }

        const entryAgent = teamAgents.find((a: any) => a.id === team.entry_agent) || teamAgents[0];

        logger.info(
          'RUN',
          `Started session=#${sessionId} team="${team.name}" workflow=${team.workflow_type} entry="${entryAgent.name}" prompt="${truncateLog(userPrompt, 100)}"`,
        );

        this.broker.emit(sessionId, 'run_started', {
          sessionId,
          runId,
          entryAgent: entryAgent.name,
        });

        output = await this.executeTeamInternal({
          sessionId,
          team,
          teamAgents,
          prompt: userPrompt,
          runId,
          isRootConversation: true,
          limits,
          workspaceRoot,
          signal: abortController.signal,
        });
      }

      logger.info('RUN', `Completed session=#${sessionId} in ${Date.now() - runStart}ms (output=${output.length} chars)`);
      this.broker.emit(sessionId, 'done', { sessionId, status: 'completed' });
      return { runId, output };
    } catch (err: any) {
      logger.error('RUN', `Failed session=#${sessionId} after ${Date.now() - runStart}ms`, err);
      this.broker.emit(sessionId, 'error', { message: err.message || String(err) });
      this.broker.emit(sessionId, 'done', { sessionId, status: 'error' });
      throw err;
    } finally {
      this.broker.finishRun(sessionId);
    }
  }
}
