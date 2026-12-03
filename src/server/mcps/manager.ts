import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import type { Knex } from 'knex';
import { logger } from '../config/logger.ts';

export interface McpRow {
  id: number;
  name: string;
  description: string | null;
  transport: 'stdio' | 'streamable_http' | 'sse';
  command: string | null;
  args: string;
  env: string;
  url: string | null;
  headers: string;
  is_enabled: number | boolean;
  require_approval: number | boolean;
  cached_tools: string;
}

export interface DiscoveredMcpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

interface PooledClient {
  client: Client;
  lastUsed: number;
}

export class McpManager {
  private readonly db: Knex;
  private readonly pool = new Map<number, PooledClient>();
  private readonly idleTimer: NodeJS.Timeout;
  private readonly idleTimeoutMs: number;

  constructor(db: Knex, idleTimeoutMs = 5 * 60 * 1000) {
    this.db = db;
    this.idleTimeoutMs = idleTimeoutMs;
    this.idleTimer = setInterval(() => {
      this.evictIdle().catch(() => {});
    }, 60_000);
    if (this.idleTimer.unref) this.idleTimer.unref();
  }

  private async evictIdle(): Promise<void> {
    const now = Date.now();
    for (const [id, entry] of this.pool.entries()) {
      if (now - entry.lastUsed > this.idleTimeoutMs) {
        this.pool.delete(id);
        logger.info('MCP', `Evicting idle MCP client #${id}`);
        await entry.client.close().catch(() => {});
      }
    }
  }

  private async connectRow(row: McpRow): Promise<Client> {
    logger.info('MCP', `Connecting to "${row.name}" via ${row.transport}`);
    const client = new Client({ name: 'agents-flows', version: '1.0.0' }, { capabilities: {} });

    if (row.transport === 'stdio') {
      if (!row.command) throw new Error(`MCP "${row.name}" requires command for stdio transport.`);
      const args = JSON.parse(row.args || '[]') as string[];
      const envObj = JSON.parse(row.env || '{}') as Record<string, string>;
      const transport = new StdioClientTransport({
        command: row.command,
        args,
        env: { ...process.env, ...envObj } as Record<string, string>,
      });
      await client.connect(transport);
      return client;
    }

    if (!row.url) throw new Error(`MCP "${row.name}" requires url for ${row.transport} transport.`);
    const headers = JSON.parse(row.headers || '{}') as Record<string, string>;
    const parsedUrl = new URL(row.url);

    if (row.transport === 'streamable_http') {
      const transport = new StreamableHTTPClientTransport(parsedUrl, {
        requestInit: { headers },
      });
      await client.connect(transport);
      return client;
    }

    const transport = new SSEClientTransport(parsedUrl, {
      requestInit: { headers },
    });
    await client.connect(transport);
    return client;
  }

  async getClient(mcpId: number): Promise<Client> {
    const existing = this.pool.get(mcpId);
    if (existing) {
      existing.lastUsed = Date.now();
      return existing.client;
    }

    const row = (await this.db('mcps').where({ id: mcpId }).first()) as McpRow | undefined;
    if (!row) throw new Error(`MCP id ${mcpId} not found.`);
    if (!row.is_enabled) throw new Error(`MCP "${row.name}" is disabled.`);

    const client = await this.connectRow(row);
    this.pool.set(mcpId, { client, lastUsed: Date.now() });
    return client;
  }

  async testAndSyncTools(mcpId: number): Promise<DiscoveredMcpTool[]> {
    // Force fresh connection to test health
    await this.closeClient(mcpId);
    const client = await this.getClient(mcpId);
    const result = await client.listTools();
    const tools: DiscoveredMcpTool[] = (result.tools || []).map((t) => ({
      name: t.name,
      description: t.description || '',
      inputSchema: (t.inputSchema || { type: 'object', properties: {} }) as Record<string, unknown>,
    }));

    await this.db('mcps').where({ id: mcpId }).update({
      cached_tools: JSON.stringify(tools),
      updated_at: this.db.fn.now(),
    });
    logger.info('MCP', `Synced ${tools.length} tool(s) from MCP #${mcpId}`);
    return tools;
  }

  async callTool(mcpId: number, toolName: string, args: Record<string, unknown>): Promise<string> {
    let client = await this.getClient(mcpId);
    try {
      const res = await client.callTool({ name: toolName, arguments: args });
      if (Array.isArray(res.content)) {
        return res.content
          .map((c: any) => (c.type === 'text' ? c.text : JSON.stringify(c)))
          .join('\n');
      }
      return JSON.stringify(res);
    } catch (err) {
      logger.warn('MCP', `Tool "${toolName}" failed on MCP #${mcpId}, reconnecting once`);
      // One reconnect retry in case stdio/remote transport dropped
      await this.closeClient(mcpId);
      client = await this.getClient(mcpId);
      const res = await client.callTool({ name: toolName, arguments: args });
      if (Array.isArray(res.content)) {
        return res.content
          .map((c: any) => (c.type === 'text' ? c.text : JSON.stringify(c)))
          .join('\n');
      }
      return JSON.stringify(res);
    }
  }

  async closeClient(mcpId: number): Promise<void> {
    const entry = this.pool.get(mcpId);
    if (entry) {
      this.pool.delete(mcpId);
      await entry.client.close().catch(() => {});
    }
  }

  async shutdownAll(): Promise<void> {
    clearInterval(this.idleTimer);
    for (const [id] of this.pool.entries()) {
      await this.closeClient(id);
    }
  }
}
