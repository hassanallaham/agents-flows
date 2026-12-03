import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';

const schema = z.object({
  id: z.number().int().positive().describe('Memory ID to delete'),
});

class DeleteMemoryTool extends BaseTool<typeof schema> {
  readonly name = 'delete_memory';
  readonly description = 'Delete one of the current memory owner agent memories by ID.';
  readonly inputsSchema = schema;
  readonly requireApproval = false;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    const count = await ctx.db('agents_memories')
      .where({ id: input.id, agent: ctx.memoryOwnerId })
      .del();
    if (count === 0) {
      throw new Error(`Memory ${input.id} not found for current agent.`);
    }
    return JSON.stringify({ deleted: true, id: input.id });
  }
}

export default new DeleteMemoryTool();
