import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';

const schema = z.object({
  agent: z.string().min(1).describe('Name of the contact agent to message'),
  text: z.string().min(1).describe('Message or question to send to the agent'),
});

class MessageToTool extends BaseTool<typeof schema> {
  readonly name = 'message_to';
  readonly description = 'Send a question or message synchronously to another agent in your contacts and receive its reply.';
  readonly inputsSchema = schema;
  readonly requireApproval = false;
  readonly skipTimeout = true;

  async execute(input: z.infer<typeof schema>, ctx: ToolExecutionContext): Promise<string> {
    return ctx.invokeAgent({
      targetAgentName: input.agent,
      prompt: `Message from ${ctx.callerAgent.name}:\n${input.text}`,
    });
  }
}

export default new MessageToTool();
