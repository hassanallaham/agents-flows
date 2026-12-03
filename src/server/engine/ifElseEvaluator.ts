import type { Knex } from 'knex';
import { getLlmAdapter } from '../providers/index.ts';
import type { CompatibleWith, ModelConfig, ProviderConfig } from '../providers/types.ts';

export interface IfElseCaseConfig {
  id: string;
  label?: string;
  evaluator: 'json_path' | 'regex' | 'keyword' | 'numeric_compare' | 'llm_rubric';
  path?: string;
  operator?: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'not_contains' | 'exists';
  value?: string | number | boolean;
  pattern?: string;
  flags?: string;
  rubric?: string;
  modelId?: number | null;
}

export interface EvalContext {
  lastOutput: string;
  lastJson?: unknown;
  iteration: number;
  nodes: Record<string, { output: string; json?: unknown; status: string }>;
  vars: Record<string, unknown>;
}

export function tryParseJsonFromOutput(text: string): unknown | undefined {
  const trimmed = (text || '').trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    // Also check fenced ```json ... ``` blocks
    const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (match && match[1]) {
      try {
        return JSON.parse(match[1]);
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function resolveJsonPath(root: unknown, rawPath: string): unknown {
  if (root === undefined || root === null) return undefined;
  const cleaned = rawPath.trim().replace(/^\$\.?/, '');
  if (!cleaned) return root;
  const parts = cleaned.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let cur: any = root;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

function compareValues(
  actual: unknown,
  operator: IfElseCaseConfig['operator'],
  expected: string | number | boolean | undefined,
): boolean {
  switch (operator || 'eq') {
    case 'exists':
      return actual !== undefined && actual !== null && actual !== '';
    case 'contains':
      return String(actual ?? '')
        .toLowerCase()
        .includes(String(expected ?? '').toLowerCase());
    case 'not_contains':
      return !String(actual ?? '')
        .toLowerCase()
        .includes(String(expected ?? '').toLowerCase());
    case 'gt':
      return Number(actual) > Number(expected);
    case 'gte':
      return Number(actual) >= Number(expected);
    case 'lt':
      return Number(actual) < Number(expected);
    case 'lte':
      return Number(actual) <= Number(expected);
    case 'neq':
      return String(actual ?? '') !== String(expected ?? '');
    case 'eq':
    default:
      if (typeof actual === 'number' && !Number.isNaN(Number(expected))) {
        return actual === Number(expected);
      }
      if (typeof actual === 'boolean') {
        return String(actual) === String(expected).toLowerCase();
      }
      return String(actual ?? '') === String(expected ?? '');
  }
}

function resolveNumericOperand(expr: string | undefined, ctx: EvalContext): number | null {
  const raw = (expr || '').trim();
  if (!raw || raw === '$lastOutput' || raw === 'lastOutput') {
    const m = ctx.lastOutput.match(/-?\d+(\.\d+)?/);
    return m ? Number(m[0]) : null;
  }
  if (raw === '$iteration' || raw === 'iteration') {
    return ctx.iteration;
  }
  const nodeLen = raw.match(/^\$nodes\.([^.]+)\.length$/);
  if (nodeLen) {
    return (ctx.nodes[nodeLen[1]]?.output || '').length;
  }
  if (raw.startsWith('$')) {
    const val = resolveJsonPath(ctx.lastJson, raw);
    const num = Number(val);
    return Number.isFinite(num) ? num : null;
  }
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

async function evaluateLlmRubric(
  db: Knex,
  c: IfElseCaseConfig,
  ctx: EvalContext,
  signal: AbortSignal,
): Promise<boolean> {
  const model = c.modelId
    ? ((await db('models').where({ id: c.modelId, type: 'llm' }).first()) as ModelConfig | undefined)
    : ((await db('models').where({ type: 'llm' }).orderBy('id', 'asc').first()) as ModelConfig | undefined);
  if (!model) return false;
  const provider = (await db('providers').where({ id: model.provider }).first()) as ProviderConfig | undefined;
  if (!provider) return false;

  const adapter = getLlmAdapter(provider.compatible_with as CompatibleWith);
  const rubricText = c.rubric || c.pattern || String(c.value || '');
  let responseText = '';
  const stream = adapter.streamChat(
    {
      provider,
      model,
      systemPrompt:
        'You are a strict binary condition evaluator. Respond with JSON {"match": true} or {"match": false} and nothing else.',
      messages: [
        {
          role: 'user',
          content: `Rubric:\n${rubricText}\n\nCandidate Output:\n${ctx.lastOutput.slice(0, 4000)}`,
        },
      ],
      tools: [],
      params: {
        temperature: 0,
        max_tokens: 64,
        top_p: null,
        top_k: null,
        min_p: null,
        repeat_penalty: null,
        presence_penalty: null,
        output_type: 'json',
        output_schema: JSON.stringify({ type: 'object', properties: { match: { type: 'boolean' } } }),
      },
    },
    signal,
  );

  for await (const ev of stream) {
    if (ev.type === 'content_delta') responseText += ev.delta;
  }

  const parsed = tryParseJsonFromOutput(responseText) as { match?: boolean } | undefined;
  if (parsed && typeof parsed.match === 'boolean') return parsed.match;
  return /\b(true|yes|match|pass)\b/i.test(responseText);
}

export async function evaluateIfElseCases(
  db: Knex,
  cases: IfElseCaseConfig[],
  ctx: EvalContext,
  signal: AbortSignal,
): Promise<{ matchedHandle: string; matchedLabel: string }> {
  const parsedJson = ctx.lastJson ?? tryParseJsonFromOutput(ctx.lastOutput);
  const enrichedCtx: EvalContext = { ...ctx, lastJson: parsedJson };

  for (const c of cases) {
    let matched = false;
    if (c.evaluator === 'json_path') {
      const actual = resolveJsonPath(enrichedCtx.lastJson, c.path || '$');
      matched = compareValues(actual, c.operator, c.value ?? c.pattern);
    } else if (c.evaluator === 'regex') {
      const pat = (c.pattern || String(c.value || '')).slice(0, 500);
      if (pat) {
        try {
          const re = new RegExp(pat, (c.flags || 'i').replace(/[^gimsuy]/g, ''));
          matched = re.test(ctx.lastOutput);
        } catch {
          matched = false;
        }
      }
    } else if (c.evaluator === 'keyword') {
      const needle = String(c.pattern ?? c.value ?? '').trim();
      if (needle) {
        const contains = ctx.lastOutput.toLowerCase().includes(needle.toLowerCase());
        matched = c.operator === 'not_contains' ? !contains : contains;
      }
    } else if (c.evaluator === 'numeric_compare') {
      const left = resolveNumericOperand(c.path, enrichedCtx);
      const right = Number(c.value ?? c.pattern);
      if (left !== null && Number.isFinite(right)) {
        matched = compareValues(left, c.operator || 'gte', right);
      }
    } else if (c.evaluator === 'llm_rubric') {
      matched = await evaluateLlmRubric(db, c, enrichedCtx, signal);
    }

    if (matched) {
      return { matchedHandle: c.id, matchedLabel: c.label || c.id };
    }
  }

  return { matchedHandle: 'else', matchedLabel: 'else' };
}
