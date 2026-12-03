import { z } from 'zod';
import type { Knex } from 'knex';
import type { AppPaths } from '../config/env.ts';

export interface ToolExecutionContext {
  db: Knex;
  paths: AppPaths;
  workspaceRoot: string;
  sessionId: number;
  teamId: number;
  callerAgent: {
    id: number;
    name: string;
    model: number | null;
  };
  memoryOwnerId: number;
  delegationDepth: number;
  maxDelegationDepth: number;
  invocationId: string;
  parentMessageId: number | null;
  signal: AbortSignal;
  invokeAgent: (params: {
    targetAgentName: string;
    prompt: string;
    memoryOwnerId?: number;
    bypassTeamCheck?: boolean;
  }) => Promise<string>;
}

export abstract class BaseTool<TInput extends z.ZodTypeAny = z.ZodTypeAny> {
  abstract readonly name: string;
  abstract readonly description: string;
  abstract readonly inputsSchema: TInput;
  abstract readonly requireApproval: boolean;
  readonly skipTimeout: boolean = false;

  requiresApprovalForInput(_input: z.infer<TInput>): boolean {
    return false;
  }

  abstract execute(input: z.infer<TInput>, ctx: ToolExecutionContext): Promise<string>;
}

export function zodSchemaToJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  try {
    const fn = (z as unknown as { toJSONSchema?: (s: z.ZodTypeAny) => Record<string, unknown> }).toJSONSchema;
    if (typeof fn === 'function') {
      const json = fn(schema);
      delete json.$schema;
      return json;
    }
  } catch {
    // Fallback below
  }
  return { type: 'object', properties: {} };
}
