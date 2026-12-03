import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';

const schema = z.object({
  name: z.string().min(1).describe('Unique name for the new subagent'),
  description: z.string().min(1).describe('Capabilities description of the subagent'),
  system_prompt: z.string().min(1).describe('System instructions for the subagent'),
  tools: z.array(z.string()).optional().describe('Subset of caller agent tool names to grant'),
  model: z.string().optional().describe('Optional LLM model name (defaults to caller model)'),
});

class CreateSubagentTool extends BaseTool<typeof schema> {
  readonly name = 'create_subagent';
  readonly description =
    'Create a specialized subagent (restricted to a subset of your tools) and link it to your contacts and current team.';
  readonly inputsSchema = schema;
  readonly requireApproval = true;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    const existing = await ctx.db('agents').where({ name: input.name }).first();
    if (existing) {
      throw new Error(`An agent named "${input.name}" already exists.`);
    }

    // Resolve model (default to caller model)
    let modelId = ctx.callerAgent.model;
    if (input.model) {
      const m = await ctx.db('models').where({ name: input.model, type: 'llm' }).first();
      if (!m) {
        throw new Error(`Requested LLM model "${input.model}" was not found.`);
      }
      modelId = m.id;
    }

    // Privilege escalation guard: only allow a subset of the creator's assigned tools
    const callerTools = await ctx.db('agents_tools')
      .join('tools', 'agents_tools.tool', 'tools.id')
      .where('agents_tools.agent', ctx.callerAgent.id)
      .select('tools.id', 'tools.name');
    const callerToolMap = new Map<string, number>(callerTools.map((t: any) => [t.name, t.id]));

    const requestedTools = input.tools ?? [];
    const forbidden = requestedTools.filter((name) => !callerToolMap.has(name));
    if (forbidden.length > 0) {
      throw new Error(
        `Subagent cannot be granted tools you do not possess: ${forbidden.join(', ')}`,
      );
    }

    const [subagentId] = await ctx.db('agents').insert({
      name: input.name,
      description: input.description,
      system_prompt: input.system_prompt,
      model: modelId,
      temperature: 0.5,
      output_type: 'text',
      is_system: 0,
      is_subagent: 1,
      created_by_agent: ctx.callerAgent.id,
    });

    for (const toolName of requestedTools) {
      const toolId = callerToolMap.get(toolName);
      if (toolId) {
        await ctx.db('agents_tools')
          .insert({ agent: subagentId, tool: toolId })
          .onConflict(['agent', 'tool'])
          .ignore();
      }
    }

    // Auto-link into creator's contacts and current team
    await ctx.db('agent_contacts')
      .insert({ agent: ctx.callerAgent.id, contact: subagentId })
      .onConflict(['agent', 'contact'])
      .ignore();

    const maxPosRow = await ctx.db('teams_agents')
      .where({ team: ctx.teamId })
      .max('position as maxPos')
      .first();
    const nextPos = Number(maxPosRow?.maxPos ?? -1) + 1;

    await ctx.db('teams_agents')
      .insert({ team: ctx.teamId, agent: subagentId, position: nextPos })
      .onConflict(['team', 'agent'])
      .ignore();

    return JSON.stringify({
      created: true,
      id: subagentId,
      name: input.name,
      tools: requestedTools,
    });
  }
}

export default new CreateSubagentTool();
