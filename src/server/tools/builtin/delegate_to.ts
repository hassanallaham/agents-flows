import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';

const schema = z.object({
  agent: z.string().min(1).describe('Name of the contact agent to delegate the task to'),
  task: z.string().min(1).describe('Clear description of the task to perform'),
  context: z.string().optional().describe('Optional background context or constraints'),
});

class DelegateToTool extends BaseTool<typeof schema> {
  readonly name = 'delegate_to';
  readonly description = 'Delegate a task synchronously to another agent in your contacts and receive its result.';
  readonly inputsSchema = schema;
  readonly requireApproval = false;
  readonly skipTimeout = true;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    const prompt = input.context
      ? `Delegated task from ${ctx.callerAgent.name}:\n${input.task}\n\nContext:\n${input.context}`
      : `Delegated task from ${ctx.callerAgent.name}:\n${input.task}`;

    return ctx.invokeAgent({
      targetAgentName: input.agent,
      prompt,
    });
  }
}

export default new DelegateToTool();
