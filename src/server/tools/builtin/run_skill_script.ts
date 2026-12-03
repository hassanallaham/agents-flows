import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';
import { resolveWithinWorkspace } from '../../services/security.ts';

const schema = z.object({
  skill: z.string().min(1).describe('Name or slug of the assigned skill'),
  script: z.string().min(1).describe('Script filename inside the skill scripts/ directory'),
  args: z.array(z.string()).optional().describe('Optional CLI arguments passed to the script'),
});

class RunSkillScriptTool extends BaseTool<typeof schema> {
  readonly name = 'run_skill_script';
  readonly description = 'Execute a helper script bundled in an assigned skill scripts/ folder.';
  readonly inputsSchema = schema;
  readonly requireApproval = true;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    const skill = await ctx.db('skills')
      .join('agents_skills', 'skills.id', 'agents_skills.skill')
      .where('agents_skills.agent', ctx.callerAgent.id)
      .andWhere((qb) => qb.where('skills.name', input.skill).orWhere('skills.slug', input.skill))
      .select('skills.*')
      .first();

    if (!skill || !skill.folder_path) {
      throw new Error(`Skill "${input.skill}" not found or has no folder on disk.`);
    }

    const scriptsDir = path.join(skill.folder_path, 'scripts');
    const resolvedScript = resolveWithinWorkspace(scriptsDir, input.script);
    if (!fs.existsSync(resolvedScript) || !fs.statSync(resolvedScript).isFile()) {
      throw new Error(`Script "${input.script}" not found in skill "${skill.name}".`);
    }

    const ext = path.extname(resolvedScript).toLowerCase();
    const runner =
      ext === '.py' ? 'python3' : ext === '.ts' ? 'npx' : ext === '.js' || ext === '.mjs' ? 'node' : '/bin/bash';
    const runnerArgs =
      ext === '.ts' ? ['tsx', resolvedScript, ...(input.args || [])] : [resolvedScript, ...(input.args || [])];

    return new Promise((resolve, reject) => {
      const child = spawn(runner, runnerArgs, {
        cwd: skill.folder_path,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let out = '';
      let err = '';
      child.stdout.on('data', (d: Buffer) => {
        if (out.length < 32000) out += d.toString('utf8');
      });
      child.stderr.on('data', (d: Buffer) => {
        if (err.length < 32000) err += d.toString('utf8');
      });
      child.on('error', reject);
      child.on('close', (code) => {
        resolve([`Exit code: ${code ?? -1}`, out && `STDOUT:\n${out}`, err && `STDERR:\n${err}`].filter(Boolean).join('\n\n'));
      });
    });
  }
}

export default new RunSkillScriptTool();
