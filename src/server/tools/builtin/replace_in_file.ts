import fs from 'node:fs';
import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';
import { resolveWithinWorkspace } from '../../services/security.ts';

const schema = z.object({
  filePath: z.string().min(1).describe('Path to file inside workspace'),
  old: z.string().min(1).describe('Exact substring to replace'),
  new: z.string().describe('Replacement string'),
});

class ReplaceInFileTool extends BaseTool<typeof schema> {
  readonly name = 'replace_in_file';
  readonly description = 'Find and replace text inside a workspace file.';
  readonly inputsSchema = schema;
  readonly requireApproval = true;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    const resolved = resolveWithinWorkspace(ctx.workspaceRoot, input.filePath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`File not found: ${input.filePath}`);
    }
    const content = fs.readFileSync(resolved, 'utf8');
    if (!content.includes(input.old)) {
      throw new Error(`Target text not found in ${input.filePath}`);
    }
    const updated = content.replaceAll(input.old, input.new);
    fs.writeFileSync(resolved, updated, 'utf8');
    return `Replaced occurrences in ${input.filePath}`;
  }
}

export default new ReplaceInFileTool();
