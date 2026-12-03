import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';

const schema = z.object({
  request: z.string().min(1).describe('Instruction or question for memories_agent (save, recall, update, or forget)'),
});

class RemindMeTool extends BaseTool<typeof schema> {
  readonly name = 'remind_me';
  readonly description =
    'Ask the system memories_agent to store, retrieve, update, or delete memories on your behalf.';
  readonly inputsSchema = schema;
  readonly requireApproval = false;
  readonly skipTimeout = true;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    return ctx.invokeAgent({
      targetAgentName: 'memories_agent',
      prompt: `Memory request on behalf of agent "${ctx.callerAgent.name}":\n${input.request}`,
      memoryOwnerId: ctx.callerAgent.id,
      bypassTeamCheck: true,
    });
  }
}

export default new RemindMeTool();
