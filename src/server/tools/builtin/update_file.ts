import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';
import { resolveWithinWorkspace } from '../../services/security.ts';

const schema = z.object({
  filePath: z.string().min(1).describe('Path to file inside workspace'),
  text: z.string().describe('New content to write'),
  startLine: z.number().int().positive().optional().describe('Optional 1-indexed start line to replace'),
  endLine: z.number().int().positive().optional().describe('Optional 1-indexed inclusive end line to replace'),
});

class UpdateFileTool extends BaseTool<typeof schema> {
  readonly name = 'update_file';
  readonly description = 'Update all or a specific line range of a file in the workspace.';
  readonly inputsSchema = schema;
  readonly requireApproval = true;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    const resolved = resolveWithinWorkspace(ctx.workspaceRoot, input.filePath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });

    if (input.startLine !== undefined || input.endLine !== undefined) {
      if (!fs.existsSync(resolved)) {
        throw new Error(`Cannot update line range: file not found (${input.filePath})`);
      }
      const lines = fs.readFileSync(resolved, 'utf8').split(/\r?\n/);
      const start = Math.max(1, input.startLine ?? 1);
      const end = Math.min(lines.length, input.endLine ?? start);
      const replacementLines = input.text.split(/\r?\n/);
      lines.splice(start - 1, end - start + 1, ...replacementLines);
      fs.writeFileSync(resolved, lines.join('\n'), 'utf8');
      return `Updated lines ${start}-${end} in ${input.filePath}`;
    }

    fs.writeFileSync(resolved, input.text, 'utf8');
    return `Wrote ${input.text.length} bytes to ${input.filePath}`;
  }
}

export default new UpdateFileTool();
