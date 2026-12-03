import * as cheerio from 'cheerio';
import TurndownService from 'turndown';
import { assertSafePublicUrl } from './security.ts';

export interface FetchedPage {
  url: string;
  title: string;
  markdown: string;
}

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
});

export function htmlToReadableMarkdown(html: string, fallbackTitle = 'Untitled'): { title: string; markdown: string } {
  const $ = cheerio.load(html);
  const title = ($('title').first().text() || $('h1').first().text() || fallbackTitle).trim();

  $('script, style, noscript, iframe, svg, nav, footer, aside').remove();
  const mainEl = $('main').length ? $('main').first() : $('article').length ? $('article').first() : $('body').first();
  const cleanHtml = mainEl.html() || $.html();
  const markdown = turndown.turndown(cleanHtml).replace(/\n{3,}/g, '\n\n').trim();

  return { title, markdown };
}

export async function fetchUrlAsMarkdown(urlString: string, timeoutMs = 15000): Promise<FetchedPage> {
  const safeUrl = assertSafePublicUrl(urlString);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(safeUrl.toString(), {
      headers: {
        'User-Agent': 'agents-flows/1.0 (+https://localhost)',
        Accept: 'text/html,application/xhtml+xml,text/markdown,text/plain;q=0.9,*/*;q=0.8',
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${safeUrl.toString()}`);
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const rawText = await res.text();

    if (contentType.includes('text/markdown') || contentType.includes('text/plain')) {
      return {
        url: safeUrl.toString(),
        title: safeUrl.pathname.split('/').pop() || safeUrl.hostname,
        markdown: rawText.trim(),
      };
    }

    const { title, markdown } = htmlToReadableMarkdown(rawText, safeUrl.hostname);
    return {
      url: safeUrl.toString(),
      title,
      markdown,
    };
  } finally {
    clearTimeout(timer);
  }
}
