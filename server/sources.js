import { PUBLIC_URL } from './config.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const WIKI_UA = `JarvisAI/1.0 (${PUBLIC_URL}; contact: admin@jarvis.local)`;

export const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export function stripHtml(input) {
  return tidy(String(input ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' '));
}

export function excerpt(input, max) {
  const s = stripHtml(input);
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (end > max * 0.55) return cut.slice(0, end + 1);
  return `${cut.replace(/\s+\S*$/, '')}\u2026`;
}

async function fetchText(url, timeoutMs = 9500) {
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9', accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return '';
    return await res.text();
  } catch {
    return '';
  }
}

async function wikiResearch(topic) {
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(topic)}&gsrlimit=5&prop=extracts|pageimages|info|pageprops&inprop=url&exintro=1&explaintext=1&piprop=thumbnail&pithumbsize=900&format=json&origin=*`;
    const res = await fetch(url, { headers: { 'user-agent': WIKI_UA, accept: 'application/json' }, signal: AbortSignal.timeout(9000) });
    if (!res.ok) return [];
    const data = await res.json();
    const pages = data?.query?.pages ? Object.values(data.query.pages) : [];
    return pages.map((p) => ({
      index: Number(p.index) || 0,
      title: stripHtml(p.title).slice(0, 120),
      url: String(p.fullurl || ''),
      extract: stripHtml(p.extract).slice(0, 1600),
      image: p.thumbnail?.source ? String(p.thumbnail.source).split('?')[0] : '',
      disambiguation: Boolean(p.pageprops && Object.prototype.hasOwnProperty.call(p.pageprops, 'disambiguation')),
    }))
      .filter((p) => p.extract && p.url && !p.disambiguation && !/ may refer to:?\s*$/i.test(p.extract))
      .sort((a, b) => {
        const q = topic.trim().toLowerCase();
        const sa = (a.image ? 1 : 0) + Math.min(a.extract.length / 1200, 1.5) + (a.title.toLowerCase() === q ? 2.5 : 0);
        const sb = (b.image ? 1 : 0) + Math.min(b.extract.length / 1200, 1.5) + (b.title.toLowerCase() === q ? 2.5 : 0);
        return sb - sa || a.index - b.index;
      });
  } catch {
    return [];
  }
}

async function rssResearch(url) {
  const xml = await fetchText(url);
  if (!xml) return [];
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 8).map((m) => {
    const block = m[1];
    const tag = (name) => {
      const found = new RegExp('<' + name + '[^>]*>(.*?)</' + name + '>', 's').exec(block);
      return found ? stripHtml(found[1]) : '';
    };
    return { title: tag('title').slice(0, 140), url: tag('link').slice(0, 500), snippet: tag('description').slice(0, 240) };
  }).filter((r) => r.title && /^https?:\/\//i.test(r.url));
}

async function youtubeResearch(topic) {
  const html = await fetchText(`https://www.youtube.com/results?search_query=${encodeURIComponent(topic)}&hl=en&gl=US`, 11000);
  const match = html.match(/ytInitialData\s*=\s*(\{[\s\S]*?\});<\/script>/) || html.match(/"ytInitialData":(\{[\s\S]*?\}),"ytInitialPlayerResponse"/);
  if (!match) return [];
  let data;
  try { data = JSON.parse(match[1]); } catch { return []; }
  const out = [];
  const seen = new Set();
  let steps = 0;
  const visit = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 12 || out.length >= 6 || steps > 45000) return;
    steps += 1;
    const v = node.videoRenderer;
    if (v && v.videoId && !seen.has(v.videoId) && !v.upcomingEventData) {
      seen.add(v.videoId);
      const title = stripHtml(v.title?.runs?.[0]?.text || v.title?.simpleText || '').slice(0, 120);
      const channel = stripHtml(v.ownerText?.runs?.[0]?.text || '').slice(0, 60);
      if (title) {
        out.push({
          id: String(v.videoId),
          title,
          url: `https://www.youtube.com/watch?v=${v.videoId}`,
          thumb: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
          channel,
          length: stripHtml(v.lengthText?.simpleText || '').slice(0, 12),
        });
      }
    }
    for (const key in node) visit(node[key], depth + 1);
  };
  visit(data, 0);
  return out;
}

async function wikiRest(topic) {
  try {
    const slug = encodeURIComponent(topic.trim().replace(/\s+/g, '_'));
    const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`, {
      headers: { 'user-agent': WIKI_UA, accept: 'application/json' },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return [];
    const p = await res.json();
    if (!p || p.type === 'disambiguation' || typeof p.extract !== 'string' || p.extract.trim().length < 40) return [];
    const title = stripHtml(p.title || topic).slice(0, 120);
    return [{
      index: 0,
      title,
      url: String(p.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${slug}`),
      extract: stripHtml(p.extract).slice(0, 1600),
      image: p.thumbnail?.source ? String(p.thumbnail.source).split('?')[0] : '',
      disambiguation: false,
    }];
  } catch {
    return [];
  }
}

export async function gatherSources(topic) {
  const [wikiMain, news, bing, videos] = await Promise.all([
    wikiResearch(topic),
    rssResearch(`https://news.google.com/rss/search?q=${encodeURIComponent(topic)}&hl=en-GB&gl=GB&ceid=GB:en`),
    rssResearch(`https://www.bing.com/search?format=rss&q=${encodeURIComponent(topic)}`),
    youtubeResearch(topic),
  ]);
  const wiki = wikiMain.length ? wikiMain : await wikiRest(topic);
  const results = [];
  const seen = new Set();
  for (const r of [...news, ...bing]) {
    const key = r.title.toLowerCase().slice(0, 60);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    results.push(r);
  }
  return { wiki, results, videos };
}
