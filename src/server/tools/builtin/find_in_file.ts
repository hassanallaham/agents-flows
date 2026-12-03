import fs from 'node:fs';
import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';
import { resolveWithinWorkspace } from '../../services/security.ts';

const schema = z.object({
  filePath: z.string().min(1).describe('Path to file inside workspace'),
  query: z.string().min(1).describe('Search term to find'),
});

class FindInFileTool extends BaseTool<typeof schema> {
  readonly name = 'find_in_file';
  readonly description = 'Find occurrences of a term in a workspace file and return matching line numbers and lines.';
  readonly inputsSchema = schema;
  readonly requireApproval = false;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    const resolved = resolveWithinWorkspace(ctx.workspaceRoot, input.filePath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`File not found: ${input.filePath}`);
    }
    const lines = fs.readFileSync(resolved, 'utf8').split(/\r?\n/);
    const matches: string[] = [];
    const lowerQuery = input.query.toLowerCase();
    lines.forEach((line, idx) => {
      if (line.toLowerCase().includes(lowerQuery)) {
        matches.push(`${idx + 1}: ${line}`);
      }
    });
    return matches.length > 0 ? matches.join('\n') : `No matches found for "${input.query}" in ${input.filePath}`;
  }
}

export default new FindInFileTool();
