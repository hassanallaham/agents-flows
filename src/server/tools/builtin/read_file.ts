import fs from 'node:fs';
import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';
import { resolveWithinWorkspace } from '../../services/security.ts';

const schema = z.object({
  filePath: z.string().min(1).describe('Relative or workspace-contained path to file'),
  startLine: z.number().int().positive().optional().describe('1-indexed start line'),
  endLine: z.number().int().positive().optional().describe('1-indexed inclusive end line'),
});

class ReadFileTool extends BaseTool<typeof schema> {
  readonly name = 'read_file';
  readonly description = 'Read all or a line range of a file inside the workspace.';
  readonly inputsSchema = schema;
  readonly requireApproval = false;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    const resolved = resolveWithinWorkspace(ctx.workspaceRoot, input.filePath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`File not found: ${input.filePath}`);
    }
    const content = fs.readFileSync(resolved, 'utf8');
    const lines = content.split(/\r?\n/);
    if (input.startLine !== undefined || input.endLine !== undefined) {
      const start = Math.max(1, input.startLine ?? 1);
      const end = Math.min(lines.length, input.endLine ?? lines.length);
      return lines
        .slice(start - 1, end)
        .map((line, idx) => `${start + idx}: ${line}`)
        .join('\n');
    }
    return content;
  }
}

export default new ReadFileTool();
