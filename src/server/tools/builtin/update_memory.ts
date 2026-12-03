import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';
import { hashMemoryText } from '../../services/security.ts';

const schema = z.object({
  id: z.number().int().positive().describe('Memory ID to update'),
  memo: z.string().min(1).optional().describe('Updated memory text'),
  category: z.string().nullable().optional().describe('Updated category'),
  tags: z.array(z.string()).optional().describe('Updated tags array'),
});

class UpdateMemoryTool extends BaseTool<typeof schema> {
  readonly name = 'update_memory';
  readonly description = 'Update an existing memory record owned by the current memory owner agent.';
  readonly inputsSchema = schema;
  readonly requireApproval = false;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    const existing = await ctx.db('agents_memories')
      .where({ id: input.id, agent: ctx.memoryOwnerId })
      .first();
    if (!existing) {
      throw new Error(`Memory ${input.id} not found for current agent.`);
    }

    const patch: Record<string, unknown> = { updated_at: ctx.db.fn.now() };
    if (input.memo !== undefined) {
      patch.memory = input.memo.trim();
      patch.memory_hash = hashMemoryText(input.memo);
    }
    if (input.category !== undefined) {
      patch.category = input.category ? input.category.trim() : null;
    }
    if (input.tags !== undefined) {
      patch.tags = JSON.stringify(input.tags.map((t) => t.trim().toLowerCase()).filter(Boolean));
    }

    await ctx.db('agents_memories').where({ id: input.id }).update(patch);
    const updated = await ctx.db('agents_memories').where({ id: input.id }).first();
    return JSON.stringify(updated);
  }
}

export default new UpdateMemoryTool();
