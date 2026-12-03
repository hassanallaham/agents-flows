import { z } from 'zod';
import { BaseTool, type ToolExecutionContext } from '../BaseTool.ts';
import { fetchUrlAsMarkdown } from '../../services/fetchUrl.ts';

const schema = z.object({
  url: z.string().url().describe('HTTP or HTTPS URL to fetch and parse as Markdown'),
});

class FetchUrlTool extends BaseTool<typeof schema> {
  readonly name = 'fetch_url';
  readonly description = 'Fetch a public web page and return its readable content parsed as Markdown.';
  readonly inputsSchema = schema;
  readonly requireApproval = false;

  async execute(input: z.infer<typeof schema>): Promise<string> {
    const page = await fetchUrlAsMarkdown(input.url);
    return `# ${page.title}\nSource: ${page.url}\n\n${page.markdown}`;
  }
}

export default new FetchUrlTool();
