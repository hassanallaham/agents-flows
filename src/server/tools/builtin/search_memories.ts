import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';

const schema = z.object({
  query: z.string().optional().describe('Keyword to match in memory text'),
  category: z.string().optional().describe('Category filter'),
  tag: z.string().optional().describe('Tag filter'),
});

class SearchMemoriesTool extends BaseTool<typeof schema> {
  readonly name = 'search_memories';
  readonly description = 'Search memories belonging to the current memory owner agent by keyword, category, or tag.';
  readonly inputsSchema = schema;
  readonly requireApproval = false;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    let q = ctx.db('agents_memories').where({ agent: ctx.memoryOwnerId });
    if (input.category) {
      q = q.whereRaw('LOWER(category) = ?', [input.category.trim().toLowerCase()]);
    }
    if (input.query) {
      q = q.where('memory', 'like', `%${input.query.trim()}%`);
    }
    const rows = await q.orderBy('updated_at', 'desc').limit(50);
    const filtered = input.tag
      ? rows.filter((r: any) => {
          try {
            const arr = JSON.parse(r.tags || '[]') as string[];
            return arr.includes(input.tag!.trim().toLowerCase());
          } catch {
            return false;
          }
        })
      : rows;

    return JSON.stringify(filtered, null, 2);
  }
}

export default new SearchMemoriesTool();
