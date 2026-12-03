import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';
import { hashMemoryText } from '../../services/security.ts';

const schema = z.object({
  memo: z.string().min(1).describe('Memory text to store'),
  category: z.string().optional().describe('Optional memory category'),
  tags: z.array(z.string()).optional().describe('Optional tags list'),
});

class AddMemoryTool extends BaseTool<typeof schema> {
  readonly name = 'add_memory';
  readonly description = 'Create a new persistent memory record for the current memory owner agent.';
  readonly inputsSchema = schema;
  readonly requireApproval = false;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    const normalizedTags = (input.tags || []).map((t) => t.trim().toLowerCase()).filter(Boolean);
    const memoryHash = hashMemoryText(input.memo);

    const existing = await ctx.db('agents_memories')
      .where({ agent: ctx.memoryOwnerId, memory_hash: memoryHash })
      .first();

    if (existing) {
      return JSON.stringify({ alreadyExists: true, memory: existing });
    }

    const [id] = await ctx.db('agents_memories').insert({
      agent: ctx.memoryOwnerId,
      category: input.category?.trim() || null,
      tags: JSON.stringify(normalizedTags),
      memory: input.memo.trim(),
      memory_hash: memoryHash,
    });

    const created = await ctx.db('agents_memories').where({ id }).first();
    return JSON.stringify(created);
  }
}

export default new AddMemoryTool();
