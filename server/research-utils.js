// Shared text and live-search helpers for the tools and PC research reader.

export const RESEARCH_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

export const tidy = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

export function decodeEntities(input) {
  return String(input ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, '\u2014')
    .replace(/&ndash;/gi, '\u2013')
    .replace(/&hellip;/gi, '\u2026')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

export function stripTags(input) {
  return tidy(decodeEntities(String(input ?? '').replace(/<[^>]+>/g, ' ')));
}

export async function readLimitedText(res, limit) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const buf = Buffer.from(value);
      chunks.push(buf);
      size += buf.length;
      if (size >= limit) {
        try { await reader.cancel(); } catch {}
        break;
      }
    }
  } finally {
    try { reader.releaseLock?.(); } catch {}
  }
  return Buffer.concat(chunks).subarray(0, limit).toString('utf8');
}

export function htmlToText(html) {
  const raw = String(html || '');
  const titleM = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw);
  const title = titleM ? stripTags(titleM[1]).slice(0, 200) : '';
  let desc = '';
  for (const m of raw.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/(?:name|property)\s*=\s*["'](?:description|og:description|twitter:description)["']/i.test(tag)) continue;
    const c = /content\s*=\s*["']([^"']*)["']/i.exec(tag);
    if (c) {
      desc = stripTags(c[1]).slice(0, 300);
      if (desc) break;
    }
  }
  let body = raw
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<head\b[\s\S]*?<\/head>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  body = body
    .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/main|\/blockquote|\/pre)[^>]*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' ');
  body = decodeEntities(body)
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, desc, text: body };
}

export function excerpt(input, max) {
  const s = tidy(input);
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (end > max * 0.55) return cut.slice(0, end + 1);
  return `${cut.replace(/\s+\S*$/, '')}\u2026`;
}

async function fetchText(url, { timeoutMs = 10000, userAgent = RESEARCH_UA, accept = '*/*' } = {}) {
  const res = await fetch(url, {
    headers: { 'user-agent': userAgent, accept },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    try { await res.body?.cancel?.(); } catch {}
    throw new Error('Live source failed.');
  }
  return await res.text();
}

export function rssItems(xml, max = 6, { sourceFallback = true, snippetMax = 280, withDate = true } = {}) {
  const out = [];
  for (const match of String(xml || '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = match[1];
    const tag = (name) => {
      const found = new RegExp(`<${name}[^>]*>(.*?)</${name}>`, 's').exec(block);
      return found ? decodeEntities(found[1]) : '';
    };
    const title = stripTags(tag('title')).slice(0, 180);
    const url = stripTags(tag('link')).slice(0, 500);
    if (!title || !/^https?:\/\//i.test(url)) continue;
    let source = stripTags(tag('source')).slice(0, 60);
    if (!source && sourceFallback) {
      try { source = new URL(url).hostname.replace(/^www\./, ''); } catch { source = ''; }
    }
    const snippet = stripTags(tag('description')).slice(0, snippetMax);
    out.push({ title, url, source, snippet, date: withDate ? tidy(tag('pubDate')).slice(0, 40) : '' });
    if (out.length >= max) break;
  }
  return out;
}

export async function newsSearch(query, max = 6, options = {}) {
  const {
    userAgent = RESEARCH_UA,
    bingFallback = false,
    ...rssOptions
  } = options;
  try {
    const xml = await fetchText(`https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-GB&gl=GB&ceid=GB:en`, {
      timeoutMs: 10000,
      userAgent,
      accept: 'application/rss+xml,application/xml,text/xml',
    });
    const items = rssItems(xml, max, rssOptions);
    if (items.length) return items;
  } catch {}
  if (!bingFallback) return [];
  try {
    const xml = await fetchText(`https://www.bing.com/search?format=rss&q=${encodeURIComponent(`${query} news`)}`, {
      timeoutMs: 9000,
      userAgent,
      accept: 'application/rss+xml,application/xml,text/xml',
    });
    return rssItems(xml, max, rssOptions);
  } catch {
    return [];
  }
}

export async function wikiSearch(query, max = 3, options = {}) {
  const {
    userAgent = RESEARCH_UA,
    snippetMax = 520,
    sourceName = '',
    filterDisambiguation = false,
  } = options;
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=${max + 2}&prop=extracts|info&inprop=url&exintro=1&explaintext=1&format=json&origin=*`;
    const res = await fetch(url, {
      headers: { 'user-agent': userAgent, accept: 'application/json' },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const pages = data?.query?.pages ? Object.values(data.query.pages) : [];
    return pages
      .map((p) => ({ index: Number(p.index) || 0, title: stripTags(p.title), url: String(p.fullurl || ''), extract: stripTags(p.extract) }))
      .filter((p) => p.title && /^https?:\/\//i.test(p.url) && p.extract.length > 40 && !(filterDisambiguation && / may refer to:?\s*$/i.test(p.extract)))
      .sort((a, b) => a.index - b.index)
      .slice(0, max)
      .map((p) => ({
        title: p.title,
        url: p.url,
        snippet: excerpt(p.extract, snippetMax),
        ...(sourceName ? { source: sourceName } : {}),
      }));
  } catch {
    return [];
  }
}
