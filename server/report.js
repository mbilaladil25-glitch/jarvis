import { readJson, sendJson } from './http.js';
import { completeChat } from './upstream.js';
import { gatherSources, excerpt, tidy } from './sources.js';

const REPORT_SYSTEM = `You are JARVIS, a research editor. Return ONLY strict JSON (no markdown fences, no prose) with this shape:
{"title":"","kicker":"","abstract":"","findings":[""],"sections":[{"label":"","title":"","body":""}],"chart":{"title":"","unit":"","note":"","points":[{"label":"","value":0}]},"stat":{"label":"","value":"","note":""},"quote":{"text":"","by":""},"tags":[""]}
Rules:
- Use ONLY facts in the dossier. Never invent numbers, names or quotes.
- abstract: 45-70 words, plain and specific.
- findings: 3-4 one-sentence findings.
- sections: 2-3 sections, each body 55-90 words, short labels (CONTEXT, SIGNAL, RISKS, OUTLOOK).
- chart: 4-6 points only when the dossier has numbers or a clear publisher mix; otherwise set chart to null.
- stat: one headline figure from the dossier, 1-14 characters. If none, use the number of links reviewed.
- quote: only a verbatim quote from the dossier, else empty strings.
- tags: 3-5 short lowercase tags.
- Write for the host, address is not needed inside the report. Return JSON only.`;

function parseReportJson(text) {
  let s = String(text || '').trim();
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function askModel(topic, dossier) {
  const prompt = `TOPIC: ${topic}\nDATE: ${new Date().toISOString().slice(0, 10)}\n\nDOSSIER\n${dossier}\n\nReturn the JSON report only.`;
  try {
    const { text } = await completeChat({
      messages: [{ role: 'user', content: prompt }],
      system: REPORT_SYSTEM,
      signal: AbortSignal.timeout(85000),
      maxTokens: 1400,
    });
    return parseReportJson(text);
  } catch (err) {
    console.warn(`[jarvis] report model failed: ${err?.detail || err?.message || err}`);
    return null;
  }
}

function cleanField(v, n) {
  return tidy(v).replace(/[<>]/g, '').slice(0, n);
}

function shortDomain(domain) {
  const parts = String(domain || '').split('.').filter(Boolean);
  if (!parts.length) return 'source';
  let i = parts.length - 1;
  if (i > 0 && /^(co|com|org|net|gov|ac|edu|ne|or|go)$/i.test(parts[i - 1])) i -= 1;
  const base = parts[Math.max(0, i - 1)] || parts[0];
  return base.replace(/[^a-z0-9-]/gi, '').slice(0, 14) || 'source';
}

function normalizeReport(topic, ai, wiki, results, videos) {
  const first = wiki[0] || null;
  const sources = [];
  const seen = new Set();
  const pushSource = (title, url, snippet, domainIn) => {
    if (!url || seen.has(url) || !/^https?:\/\//i.test(url)) return;
    let domain = String(domainIn || '');
    if (!domain) {
      try { domain = new URL(url).hostname.replace(/^www\./, ''); } catch { return; }
    }
    seen.add(url);
    sources.push({ title: cleanField(title, 120), url, domain, snippet: cleanField(snippet, 200) });
  };
  if (first) pushSource(`Wikipedia - ${first.title}`, first.url, first.extract.slice(0, 160), 'en.wikipedia.org');
  for (const r of results) pushSource(r.title, r.url, r.snippet);

  const findings = (Array.isArray(ai?.findings) ? ai.findings : []).map((f) => cleanField(f, 190)).filter(Boolean).slice(0, 4);
  const rawSections = Array.isArray(ai?.sections) ? ai.sections.map((s) => ({
    label: cleanField(s?.label, 24) || 'ANALYSIS',
    title: cleanField(s?.title, 90),
    body: cleanField(s?.body, 900),
  })).filter((s) => s.title && s.body).slice(0, 3) : [];

  let chart = null;
  const rawChart = ai?.chart;
  if (rawChart && Array.isArray(rawChart.points)) {
    const points = rawChart.points.map((p) => ({ label: cleanField(p?.label, 18), value: Number(p?.value) }))
      .filter((p) => p.label && Number.isFinite(p.value)).slice(0, 6);
    if (points.length >= 3) {
      chart = { title: cleanField(rawChart.title, 80) || 'KEY FIGURES', unit: cleanField(rawChart.unit, 10), note: cleanField(rawChart.note, 160), points };
    }
  }
  if (!chart) {
    const counts = new Map();
    for (const s of sources) counts.set(s.domain, (counts.get(s.domain) || 0) + 1);
    const points = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([domain, value]) => ({ label: shortDomain(domain), value }));
    if (points.length >= 3 && points.some((p) => p.value > 1)) {
      chart = { title: 'SOURCE MIX BY PUBLISHER', unit: 'LINKS', note: 'References per publisher. Coverage, not a measurement.', points };
    } else {
      const depth = results.slice(0, 5).map((r) => {
        let label = 'source';
        try { label = shortDomain(new URL(r.url).hostname.replace(/^www\./, '')); } catch {}
        return { label, value: Math.max(1, String(r.snippet || r.title || '').trim().split(/\s+/).length) };
      });
      if (depth.length >= 3) {
        chart = { title: 'SOURCE DEPTH', unit: 'WORDS', note: 'Words per publisher summary. Coverage, not a measurement.', points: depth };
      }
    }
  }

  const stat = ai?.stat && cleanField(ai.stat.value, 16)
    ? { label: cleanField(ai.stat.label, 24) || 'KEY FIGURE', value: cleanField(ai.stat.value, 16), note: cleanField(ai.stat.note, 120) }
    : { label: 'LINKS REVIEWED', value: String(sources.length), note: 'Independent references gathered for this report' };
  const quote = ai?.quote && cleanField(ai.quote.text, 200) && cleanField(ai.quote.by, 60)
    ? { text: cleanField(ai.quote.text, 200), by: cleanField(ai.quote.by, 60) }
    : undefined;
  const abstract = cleanField(ai?.abstract, 520) || (first ? excerpt(first.extract, 480) : (results[0] ? excerpt(results[0].snippet, 480) : `A field report on ${topic}.`));
  let sections = rawSections;
  if (!sections.length) {
    sections = [
      { label: 'CONTEXT', title: first ? first.title : topic, body: first ? excerpt(first.extract, 650) : abstract },
      { label: 'SIGNAL', title: 'What the reporting says', body: excerpt(results.slice(0, 3).map((r) => `${r.title}: ${r.snippet}`).join(' '), 650) || abstract },
    ].filter((s) => s.title && s.body);
  }
  let tags = (Array.isArray(ai?.tags) ? ai.tags : []).map((t) => cleanField(t, 24).toLowerCase().replace(/^#/, '')).filter(Boolean).slice(0, 5);
  if (!tags.length) tags = topic.split(/\s+/).filter((w) => w.length > 2).slice(0, 4).map((w) => w.toLowerCase().replace(/[^a-z0-9-]/g, ''));
  if (!tags.length) tags = ['report'];

  let fallbackFindings = [];
  if (!findings.length) {
    fallbackFindings = results.slice(0, 4).map((r) => cleanField(r.title, 160));
    if (fallbackFindings.length < 3 && first) fallbackFindings.push(excerpt(first.extract, 180));
  }

  return {
    topic,
    title: cleanField(ai?.title, 90) || (first ? first.title : topic),
    kicker: (() => { const k = cleanField(ai?.kicker, 60); return k && !/^\d{4}-\d{2}-\d{2}$/.test(k) && !/^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/.test(k) ? k : 'FIELD REPORT / OPEN SOURCES'; })(),
    abstract,
    findings: findings.length ? findings : fallbackFindings,
    sections,
    ...(chart ? { chart } : {}),
    ...(quote ? { quote } : {}),
    stat,
    hero: first?.image ? { url: first.image, caption: first.title, credit: 'Wikimedia Commons', link: first.url } : undefined,
    videos: videos.slice(0, 6),
    sources: sources.slice(0, 6),
    tags,
    ai: Boolean(ai && ai.title),
    generatedAt: new Date().toISOString(),
  };
}

export async function handleReport(req, res) {
  const body = await readJson(req, res, 64 * 1024);
  if (!body || typeof body !== 'object') return;
  const topic = tidy(body.topic).slice(0, 180);
  if (!topic) {
    sendJson(res, 400, { ok: false, error: 'Enter a topic for the report.' });
    return;
  }
  const { wiki, results, videos } = await gatherSources(topic);
  if (!wiki.length && !results.length && !videos.length) {
    sendJson(res, 404, { ok: false, error: 'No sources found for that topic. Try a more specific subject.' });
    return;
  }
  const dossier = [
    `TOPIC: ${topic}`,
    `DATE: ${new Date().toISOString().slice(0, 10)}`,
    wiki.length ? `ENCYCLOPEDIA (${wiki[0].title}):\n${wiki[0].extract.slice(0, 1500)}` : '',
    wiki.length > 1 ? `MORE ENCYCLOPEDIA:\n${wiki.slice(1, 3).map((w) => `- ${w.title}: ${w.extract.slice(0, 500)}`).join('\n')}` : '',
    results.length ? 'REPORTING (title - snippet):\n' + results.slice(0, 7).map((r, i) => `${i + 1}. ${r.title} - ${r.snippet}`).join('\n') : '',
    videos.length ? 'VIDEO COVERAGE:\n' + videos.slice(0, 5).map((v) => `- ${v.title} (${v.channel})`).join('\n') : '',
  ].filter(Boolean).join('\n\n');
  const ai = await askModel(topic, dossier);
  const report = normalizeReport(topic, ai, wiki, results, videos);
  sendJson(res, 200, { ok: true, report });
}
