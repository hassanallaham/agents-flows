import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';
import { listSkillFiles } from '../../skills/manager.ts';

const schema = z.object({
  name: z.string().min(1).describe('Name or slug of the assigned skill to load'),
});

class UseSkillTool extends BaseTool<typeof schema> {
  readonly name = 'use_skill';
  readonly description =
    'Load the full SKILL.md instructions and list available scripts/references for an assigned skill.';
  readonly inputsSchema = schema;
  readonly requireApproval = false;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    const skill = await ctx.db('skills')
      .join('agents_skills', 'skills.id', 'agents_skills.skill')
      .where('agents_skills.agent', ctx.callerAgent.id)
      .andWhere((qb) => qb.where('skills.name', input.name).orWhere('skills.slug', input.name))
      .select('skills.*')
      .first();

    if (!skill) {
      throw new Error(`Skill "${input.name}" is not assigned to agent "${ctx.callerAgent.name}".`);
    }

    const files = listSkillFiles(skill.folder_path);
    return [
      `# Skill: ${skill.name}`,
      skill.description,
      '',
      '## Instructions',
      skill.instructions,
      files.scripts.length > 0 ? `\n## Available Scripts (run via run_skill_script)\n- ${files.scripts.join('\n- ')}` : '',
      files.references.length > 0 ? `\n## References\n- ${files.references.join('\n- ')}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }
}

export default new UseSkillTool();
