import crypto from 'node:crypto';
import type { Knex } from 'knex';
import type { AppPaths } from '../config/env.ts';
import { DEFAULT_ENGINE_LIMITS } from '../db/seed.ts';
import type { McpManager, DiscoveredMcpTool } from '../mcps/manager.ts';
import { getLlmAdapter } from '../providers/index.ts';
import type {
  CompatibleWith,
  LlmChatMessage,
  LlmToolDefinition,
  ModelConfig,
  ProviderConfig,
  ToolCallPayload,
} from '../providers/types.ts';
import type { BaseTool } from '../tools/BaseTool.ts';
import type { ToolRegistry } from '../tools/registry.ts';
import { renderSystemPrompt } from './promptRenderer.ts';
import type { RunBroker } from './sseBroker.ts';
import { logger, truncateLog } from '../config/logger.ts';

export interface EngineLimits {
  max_tool_steps: number;
  max_delegation_depth: number;
  tool_timeout_ms: number;
}

interface DagConfig {
  nodes: Array<{ id: string; agentId: number }>;
  edges: Array<{ from: string; to: string; condition?: string }>;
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

export class WorkflowEngine {
  private readonly db: Knex;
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
  ) {
    this.db = db;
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
  ): Promise<Map<string, AvailableToolEntry>> {
    const map = new Map<string, AvailableToolEntry>();

    // Native assigned tools
    const dbTools = await this.db('agents_tools')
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

    // Auto-grant use_skill / run_skill_script when agent has assigned skills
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

    // Assigned MCPs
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
  }): Promise<string> {
    if (params.signal.aborted) {
      throw new Error('Execution aborted');
    }
    if (params.delegationDepth > params.limits.max_delegation_depth) {
      throw new Error(`Maximum delegation depth (${params.limits.max_delegation_depth}) exceeded.`);
    }

    const { model, provider } = await this.resolveModelAndProvider(params.agent);
    const adapter = getLlmAdapter(provider.compatible_with as CompatibleWith);
    const toolMap = await this.buildAvailableTools(params.agent, params.extraRouterTool);
    logger.info(
      'AGENT',
      `Invoking "${params.agent.name}" (session=#${params.sessionId}, depth=${params.delegationDepth}, model=${provider.name}/${model.name}, tools=${toolMap.size})`,
    );

    // Contacts scoped to active team
    const contacts = await this.db('agent_contacts')
      .join('agents', 'agent_contacts.contact', 'agents.id')
      .join('teams_agents', 'agents.id', 'teams_agents.agent')
      .where('agent_contacts.agent', params.agent.id)
      .andWhere('teams_agents.team', params.team.id)
      .select('agents.name', 'agents.description');

    const teamMembers = await this.db('teams_agents')
      .join('agents', 'teams_agents.agent', 'agents.id')
      .where('teams_agents.team', params.team.id)
      .andWhereNot('agents.id', params.agent.id)
      .orderBy('teams_agents.position', 'asc')
      .select('agents.name', 'agents.description');

    const skills = await this.db('agents_skills')
      .join('skills', 'agents_skills.skill', 'skills.id')
      .where('agents_skills.agent', params.agent.id)
      .select('skills.name', 'skills.description', 'skills.has_scripts');

    const systemPrompt = renderSystemPrompt(params.agent.system_prompt || '', {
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
    });

    // For sub-invocations, persist incoming prompt inside isolated invocation_id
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

      // Reconstruct LLM history strictly for this thread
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

      // Create streaming assistant message row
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
              delta: ev.delta,
            });
          } else if (ev.type === 'content_delta') {
            contentAcc += ev.delta;
            this.broker.emit(params.sessionId, 'token', {
              messageId: assistantMsgId,
              agentName: params.agent.name,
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

      // 6-step sequential tool execution pipeline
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
        });

        // Step 1: Verify tool is assigned to this agent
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
          });
          this.broker.emit(params.sessionId, 'tool_result', {
            messageId: toolMsgId,
            toolCallId: tc.id,
            toolName: tc.name,
            status: 'error',
            content: msgContent,
            approvalNote: null,
          });
          continue;
        }

        // Router special pseudo-tool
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
          });
          this.broker.emit(params.sessionId, 'tool_result', {
            messageId: toolMsgId,
            toolCallId: tc.id,
            toolName: tc.name,
            status: 'completed',
            content: `Routed to ${target}`,
            approvalNote: null,
          });
          params.onRouterSelected(target);
          routed = true;
          break;
        }

        // Step 2 & 3: Validate and parse inputs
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
            });
            this.broker.emit(params.sessionId, 'tool_result', {
              messageId: toolMsgId,
              toolCallId: tc.id,
              toolName: tc.name,
              status: 'error',
              content: msgContent,
              approvalNote: null,
            });
            continue;
          }
          parsedInput = parsed.data;
        }

        // Step 4: Approval gate if required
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
            });
            continue;
          }

          await this.db('messages').where({ id: toolMsgId }).update({
            status: 'approved',
            approval_note: approvalNote,
          });
        }

        // Step 5: Execute tool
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

                if (!bypassTeamCheck) {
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

        // Step 6: Save & emit tool result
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

  async runSessionPrompt(sessionId: number, userPrompt: string): Promise<{ runId: string; output: string }> {
    const session = await this.db('sessions').where({ id: sessionId }).first();
    if (!session) throw new Error(`Session ${sessionId} not found.`);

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

    const runId = crypto.randomUUID();
    const abortController = this.broker.startRun(sessionId, runId);
    const limits = await this.getEngineLimits();
    const workspaceRoot = await this.getWorkspaceRoot();

    // Persist user prompt at root conversation scope (parent_message_id = null)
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

    const entryAgent =
      teamAgents.find((a: any) => a.id === team.entry_agent) || teamAgents[0];

    const runStart = Date.now();
    logger.info(
      'RUN',
      `Started session=#${sessionId} team="${team.name}" workflow=${team.workflow_type} entry="${entryAgent.name}" prompt="${truncateLog(userPrompt, 100)}"`,
    );

    this.broker.emit(sessionId, 'run_started', {
      sessionId,
      runId,
      entryAgent: entryAgent.name,
    });

    try {
      let output = '';

      if (team.workflow_type === 'orchestrator') {
        output = await this.invokeAgent({
          sessionId,
          team,
          agent: entryAgent,
          invocationId: runId,
          isRootConversation: true,
          parentMessageId: null,
          calledBy: null,
          memoryOwnerId: entryAgent.id,
          delegationDepth: 0,
          limits,
          workspaceRoot,
          signal: abortController.signal,
        });
      } else if (team.workflow_type === 'sequential') {
        let currentInput = userPrompt;
        for (let i = 0; i < teamAgents.length; i++) {
          const stepAgent = teamAgents[i];
          const stepInvocationId = i === 0 ? runId : crypto.randomUUID();
          if (i > 0) {
            logger.info('HANDOFF', `"${teamAgents[i - 1].name}" -> "${stepAgent.name}" (sequential_step ${i + 1}/${teamAgents.length})`);
            this.broker.emit(sessionId, 'agent_handoff', {
              fromAgent: teamAgents[i - 1].name,
              toAgent: stepAgent.name,
              reason: 'sequential_step',
              invocationId: stepInvocationId,
            });
          }
          currentInput = await this.invokeAgent({
            sessionId,
            team,
            agent: stepAgent,
            prompt: i === 0 ? userPrompt : `Previous step (${teamAgents[i - 1].name}) output:\n${currentInput}\n\nOriginal request:\n${userPrompt}`,
            invocationId: stepInvocationId,
            isRootConversation: false,
            parentMessageId: null,
            calledBy: i === 0 ? 'user' : teamAgents[i - 1].name,
            memoryOwnerId: stepAgent.id,
            delegationDepth: 0,
            limits,
            workspaceRoot,
            signal: abortController.signal,
          });
        }
        output = currentInput;
      } else if (team.workflow_type === 'router') {
        let selectedAgentName = '';
        const specialistsList = teamAgents
          .filter((a: any) => a.id !== entryAgent.id)
          .map((a: any) => `${a.name} (${a.description})`)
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
          sessionId,
          team,
          agent: entryAgent,
          invocationId: runId,
          isRootConversation: true,
          parentMessageId: null,
          calledBy: null,
          memoryOwnerId: entryAgent.id,
          delegationDepth: 0,
          limits,
          workspaceRoot,
          signal: abortController.signal,
          extraRouterTool: routerTool,
          onRouterSelected: (name) => {
            selectedAgentName = name;
          },
        });

        const specialist =
          teamAgents.find((a: any) => a.name.toLowerCase() === selectedAgentName.toLowerCase()) ||
          teamAgents.find((a: any) => a.id !== entryAgent.id);

        if (selectedAgentName && specialist) {
          const specialistInv = crypto.randomUUID();
          logger.info('HANDOFF', `"${entryAgent.name}" -> "${specialist.name}" (router_handoff)`);
          this.broker.emit(sessionId, 'agent_handoff', {
            fromAgent: entryAgent.name,
            toAgent: specialist.name,
            reason: 'router_handoff',
            invocationId: specialistInv,
          });
          output = await this.invokeAgent({
            sessionId,
            team,
            agent: specialist,
            prompt: userPrompt,
            invocationId: specialistInv,
            isRootConversation: false,
            parentMessageId: null,
            calledBy: entryAgent.name,
            memoryOwnerId: specialist.id,
            delegationDepth: 1,
            limits,
            workspaceRoot,
            signal: abortController.signal,
          });
        } else {
          output = routerResp;
        }
      } else if (team.workflow_type === 'custom_dag') {
        const dag = (team.workflow_config ? JSON.parse(team.workflow_config) : { nodes: [], edges: [] }) as DagConfig;
        const nodesMap = new Map(dag.nodes.map((n) => [n.id, n]));
        let currentNode = dag.nodes.find((n) => n.agentId === entryAgent.id) || dag.nodes[0];
        let hop = 0;
        let lastOutput = userPrompt;

        if (!currentNode) {
          output = await this.invokeAgent({
            sessionId,
            team,
            agent: entryAgent,
            invocationId: runId,
            isRootConversation: true,
            parentMessageId: null,
            calledBy: null,
            memoryOwnerId: entryAgent.id,
            delegationDepth: 0,
            limits,
            workspaceRoot,
            signal: abortController.signal,
          });
        } else {
          while (currentNode && hop < 15) {
            hop++;
            const nodeAgent = teamAgents.find((a: any) => a.id === currentNode!.agentId) || entryAgent;
            const nodeInv = hop === 1 ? runId : crypto.randomUUID();
            lastOutput = await this.invokeAgent({
              sessionId,
              team,
              agent: nodeAgent,
              prompt: hop === 1 ? userPrompt : `Previous node output:\n${lastOutput}\n\nOriginal request:\n${userPrompt}`,
              invocationId: nodeInv,
              isRootConversation: false,
              parentMessageId: null,
              calledBy: hop === 1 ? 'user' : 'dag_workflow',
              memoryOwnerId: nodeAgent.id,
              delegationDepth: 0,
              limits,
              workspaceRoot,
              signal: abortController.signal,
            });

            const outEdges = dag.edges.filter((e) => e.from === currentNode!.id);
            const matchedEdge =
              outEdges.find((e) => e.condition && e.condition !== 'default' && lastOutput.toLowerCase().includes(e.condition.toLowerCase())) ||
              outEdges.find((e) => !e.condition || e.condition === 'default');

            if (!matchedEdge) break;
            const nextNode = nodesMap.get(matchedEdge.to);
            if (!nextNode) break;

            const nextAgent = teamAgents.find((a: any) => a.id === nextNode.agentId);
            if (nextAgent) {
              logger.info('HANDOFF', `"${nodeAgent.name}" -> "${nextAgent.name}" (dag condition="${matchedEdge.condition || 'default'}")`);
              this.broker.emit(sessionId, 'agent_handoff', {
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
