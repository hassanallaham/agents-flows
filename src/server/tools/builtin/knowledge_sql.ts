import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';
import { runKnowledgeSql, validateKnowledgeSql } from '../../services/knowledgeSql.ts';

const schema = z.object({
  sql: z
    .string()
    .min(1)
    .describe('SQL statement strictly targeting categories, tags, articles, or articles_tags'),
});

class KnowledgeSqlTool extends BaseTool<typeof schema> {
  readonly name = 'knowledge_sql';
  readonly description =
    'Query or manage the Knowledge Base (categories, tags, articles, articles_tags) using restricted SQL.';
  readonly inputsSchema = schema;
  readonly requireApproval = false;

  override requiresApprovalForInput(input: z.infer<typeof schema>): boolean {
    try {
      return validateKnowledgeSql(input.sql).isWrite;
    } catch {
      return false;
    }
  }

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    const res = await runKnowledgeSql(ctx.db, input.sql);
    return JSON.stringify(res, null, 2);
  }
}

export default new KnowledgeSqlTool();
