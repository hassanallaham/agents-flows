import Handlebars from 'handlebars';

const hbs = Handlebars.create();
hbs.registerHelper('json', (ctx: unknown) => JSON.stringify(ctx, null, 2));
hbs.registerHelper('eq', (a: unknown, b: unknown) => a === b);
hbs.registerHelper('join', (arr: unknown, sep = ', ') => (Array.isArray(arr) ? arr.join(sep) : ''));

export interface PromptTemplateContext {
  date: string;
  agent: {
    id: number;
    name: string;
    description: string;
  };
  team: {
    id: number;
    name: string;
    description: string | null;
    workflow_type: string;
  };
  contacts: Array<{ name: string; description: string }>;
  teamMembers?: Array<{ name: string; description: string }>;
  skills: Array<{ name: string; description: string; has_scripts: boolean }>;
  tools: Array<{ name: string; description: string }>;
  outputSchema: string | null;
  workflow?: {
    iteration: number;
    maxIterations: number;
    lastOutput: string;
    historySummary: Array<{
      step: number;
      nodeId: string;
      nodeLabel: string;
      iteration: number;
      summary: string;
    }>;
  };
  nodes?: Record<string, { output: string; json?: unknown; status: string }>;
}

export function renderSystemPrompt(templateSource: string, ctx: PromptTemplateContext): string {
  if (!templateSource || !templateSource.trim()) {
    return '';
  }
  const compiled = hbs.compile(templateSource, { noEscape: true });
  return compiled(ctx).trim();
}
