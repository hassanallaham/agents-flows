import * as cheerio from 'cheerio';
import type { Knex } from 'knex';
import { DEFAULT_SEARCH_PROVIDER } from '../db/seed.ts';
import { assertSafePublicUrl } from './security.ts';

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface SearchProviderSettings {
  provider: 'brave' | 'tavily' | 'serper' | 'searxng' | 'duckduckgo';
  braveApiKey?: string;
  tavilyApiKey?: string;
  serperApiKey?: string;
  searxngUrl?: string;
}

export async function getSearchSettings(db: Knex): Promise<SearchProviderSettings> {
  const row = await db('settings').where({ key: 'search_provider' }).first();
  if (!row) return DEFAULT_SEARCH_PROVIDER as SearchProviderSettings;
  try {
    return { ...DEFAULT_SEARCH_PROVIDER, ...JSON.parse(row.value) } as SearchProviderSettings;
  } catch {
    return DEFAULT_SEARCH_PROVIDER as SearchProviderSettings;
  }
}

export async function executeWebSearch(
  db: Knex,
  query: string,
  maxResults = 5,
): Promise<{ provider: string; results: SearchResult[] }> {
  const settings = await getSearchSettings(db);
  const limit = Math.min(Math.max(1, maxResults), 15);

  if (settings.provider === 'brave' && settings.braveApiKey) {
    const res = await fetch(
      `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`,
      { headers: { 'X-Subscription-Token': settings.braveApiKey, Accept: 'application/json' } },
    );
    if (!res.ok) throw new Error(`Brave search failed (${res.status})`);
    const data = (await res.json()) as { web?: { results?: Array<{ title: string; url: string; description: string }> } };
    return {
      provider: 'brave',
      results: (data.web?.results || []).slice(0, limit).map((r) => ({
        title: r.title,
        url: r.url,
        snippet: r.description || '',
      })),
    };
  }

  if (settings.provider === 'tavily' && settings.tavilyApiKey) {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: settings.tavilyApiKey, query, max_results: limit }),
    });
    if (!res.ok) throw new Error(`Tavily search failed (${res.status})`);
    const data = (await res.json()) as { results?: Array<{ title: string; url: string; content: string }> };
    return {
      provider: 'tavily',
      results: (data.results || []).slice(0, limit).map((r) => ({
        title: r.title,
        url: r.url,
        snippet: r.content || '',
      })),
    };
  }

  if (settings.provider === 'serper' && settings.serperApiKey) {
    const res = await fetch('https://google.serper.dev/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-KEY': settings.serperApiKey },
      body: JSON.stringify({ q: query, num: limit }),
    });
    if (!res.ok) throw new Error(`Serper search failed (${res.status})`);
    const data = (await res.json()) as { organic?: Array<{ title: string; link: string; snippet: string }> };
    return {
      provider: 'serper',
      results: (data.organic || []).slice(0, limit).map((r) => ({
        title: r.title,
        url: r.link,
        snippet: r.snippet || '',
      })),
    };
  }

  if (settings.provider === 'searxng' && settings.searxngUrl) {
    const safeBase = assertSafePublicUrl(settings.searxngUrl, true).toString().replace(/\/+$/, '');
    const res = await fetch(`${safeBase}/search?q=${encodeURIComponent(query)}&format=json`);
    if (!res.ok) throw new Error(`SearXNG search failed (${res.status})`);
    const data = (await res.json()) as { results?: Array<{ title: string; url: string; content?: string }> };
    return {
      provider: 'searxng',
      results: (data.results || []).slice(0, limit).map((r) => ({
        title: r.title,
        url: r.url,
        snippet: r.content || '',
      })),
    };
  }

  // DuckDuckGo HTML fallback
  const ddgRes = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
    headers: { 'User-Agent': 'agents-flows/1.0' },
  });
  if (!ddgRes.ok) {
    throw new Error(`DuckDuckGo fallback search failed (${ddgRes.status})`);
  }
  const html = await ddgRes.text();
  const $ = cheerio.load(html);
  const results: SearchResult[] = [];
  $('.result').each((_, el) => {
    if (results.length >= limit) return;
    const titleEl = $(el).find('.result__a');
    const title = titleEl.text().trim();
    const url = titleEl.attr('href') || '';
    const snippet = $(el).find('.result__snippet').text().trim();
    if (title && url) {
      results.push({ title, url, snippet });
    }
  });
  return { provider: 'duckduckgo', results };
}
