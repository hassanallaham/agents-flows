import fs from 'node:fs';
import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';
import { resolveWithinWorkspace } from '../../services/security.ts';

const schema = z.object({
  directoryPath: z.string().default('.').describe('Directory path inside workspace to list'),
});

class ListTool extends BaseTool<typeof schema> {
  readonly name = 'list';
  readonly description = 'List files and folders inside a workspace directory.';
  readonly inputsSchema = schema;
  readonly requireApproval = false;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    const resolved = resolveWithinWorkspace(ctx.workspaceRoot, input.directoryPath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`Directory not found: ${input.directoryPath}`);
    }
    const entries = fs.readdirSync(resolved, { withFileTypes: true }).map((e) => ({
      name: e.name,
      type: e.isDirectory() ? 'directory' : 'file',
    }));
    return JSON.stringify(entries, null, 2);
  }
}

export default new ListTool();
