import { spawn } from 'node:child_process';
import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';
import { resolveWithinWorkspace } from '../../services/security.ts';

const schema = z.object({
  command: z.string().min(1).describe('Shell command to execute inside the workspace'),
  cwd: z.string().optional().describe('Optional relative working directory inside workspace'),
});

class BashTool extends BaseTool<typeof schema> {
  readonly name = 'bash';
  readonly description = 'Execute a shell command inside the configured workspace directory.';
  readonly inputsSchema = schema;
  readonly requireApproval = true;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    const cwd = input.cwd ? resolveWithinWorkspace(ctx.workspaceRoot, input.cwd) : ctx.workspaceRoot;

    return new Promise((resolve, reject) => {
      const child = spawn('/bin/bash', ['-lc', input.command], {
        cwd,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';
      const maxLen = 32_000;

      const onAbort = () => {
        child.kill('SIGTERM');
      };
      ctx.signal.addEventListener('abort', onAbort, { once: true });

      child.stdout.on('data', (chunk: Buffer) => {
        if (stdout.length < maxLen) stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < maxLen) stderr += chunk.toString('utf8');
      });

      child.on('error', (err) => {
        ctx.signal.removeEventListener('abort', onAbort);
        reject(err);
      });

      child.on('close', (code) => {
        ctx.signal.removeEventListener('abort', onAbort);
        const output = [
          `Exit code: ${code ?? -1}`,
          stdout ? `STDOUT:\n${stdout.slice(0, maxLen)}` : '',
          stderr ? `STDERR:\n${stderr.slice(0, maxLen)}` : '',
        ]
          .filter(Boolean)
          .join('\n\n');
        resolve(output);
      });
    });
  }
}

export default new BashTool();
