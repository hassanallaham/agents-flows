import { evaluate } from 'mathjs';
import { z } from 'zod';
import { BaseTool } from '../BaseTool.ts';

const schema = z.object({
  expression: z.string().min(1).describe('Mathematical expression to evaluate (e.g., "12 * (4 + 3.5)")'),
});

class CalculateTool extends BaseTool<typeof schema> {
  readonly name = 'calculate';
  readonly description = 'Safely evaluate arithmetic and mathematical expressions.';
  readonly inputsSchema = schema;
  readonly requireApproval = false;

  async execute(input: z.infer<typeof schema>): Promise<string> {
    const result = evaluate(input.expression);
    return typeof result === 'object' ? JSON.stringify(result) : String(result);
  }
}

export default new CalculateTool();
