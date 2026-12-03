import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';
import { executeWebSearch } from '../../services/searchWeb.ts';

const schema = z.object({
  query: z.string().min(1).describe('Web search query'),
  maxResults: z.number().int().min(1).max(15).optional().describe('Maximum results to return (default 5)'),
});

class SearchWebTool extends BaseTool<typeof schema> {
  readonly name = 'search_web';
  readonly description = 'Search the web using the configured search provider (Brave, Tavily, Serper, SearXNG, or DuckDuckGo).';
  readonly inputsSchema = schema;
  readonly requireApproval = false;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    const res = await executeWebSearch(ctx.db, input.query, input.maxResults ?? 5);
    return JSON.stringify(res, null, 2);
  }
}

export default new SearchWebTool();
