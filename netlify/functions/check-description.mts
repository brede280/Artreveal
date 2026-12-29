import { GoogleGenAI } from '@google/genai';

function extractJsonObject(raw: string): any {
  const candidates = [raw.trim()];
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const s = raw.indexOf('{'), e = raw.lastIndexOf('}');
  if (s >= 0 && e > s) candidates.push(raw.slice(s, e + 1));
  for (const c of candidates) { try { const p = JSON.parse(c); if (p && typeof p === 'object') return p; } catch {} }
  return null;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export default async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'Methode nicht erlaubt.' }, 405);
  let body: any = {};
  try { body = await req.json(); } catch { return json({ error: 'Ungültige Anfrage.' }, 400); }
  const description = String(body.description ?? '').trim();
  const targetTitle = String(body.targetTitle ?? '').trim();
  const targetArtist = String(body.targetArtist ?? '').trim();
  const targetYear = String(body.targetYear ?? '').trim();
  if (description.length < 8) return json({ error: 'Bitte beschreibe das Gemälde etwas ausführlicher (mindestens 8 Zeichen).' }, 400);
  if (description.length > 600 || !targetTitle || !targetArtist) return json({ error: 'Ungültige Anfrageparameter.' }, 400);
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return json({ error: 'Der KI-Prüfdienst ist aktuell nicht konfiguriert (GEMINI_API_KEY fehlt).' }, 503);
  try {
    const ai = new GoogleGenAI({ apiKey });
    const prompt = [
      'Du bist ein fairer, strenger Schiedsrichter in einem deutschen Kunstquiz.',
      'Ein Spieler kennt weder den Namen des Malers noch den Titel und beschreibt stattdessen das gesuchte Gemälde:',
      `Beschreibung des Spielers: "${description}"`, '',
      'Recherchiere mit der Google-Suche anhand dieser Beschreibung, welches bekannte Gemälde dazu passt.',
      'Vergleiche anschließend, ob die Beschreibung eindeutig und treffend genug ist, um genau dieses Zielgemälde zu identifizieren:',
      `- Titel: ${targetTitle}`, `- Maler: ${targetArtist}`, targetYear ? `- Jahr: ${targetYear}` : '', '',
      'Regeln:',
      '- Setze "matched": true NUR, wenn die Beschreibung wirklich charakteristische Merkmale dieses Gemäldes nennt, sodass man es per Websuche erkennen kann.',
      '- Setze "matched": false, wenn die Beschreibung zu vage ist oder ein anderes Werk beschreibt.',
      '- Gib "guessedWork" als den wahrscheinlichsten gefundenen Werktitel (und Maler) an.',
      '- Gib "reason" als einen knappen, klaren deutschen Satz zurück.',
    ].filter(Boolean).join('\n');
    const interaction: any = await ai.interactions.create({
      model: 'gemini-helium', input: prompt, tools: [{ type: 'google_search' }], store: false,
      response_format: { type: 'text', mime_type: 'application/json', schema: { type: 'object', properties: { matched: { type: 'boolean' }, guessedWork: { type: 'string' }, reason: { type: 'string' } }, required: ['matched', 'guessedWork', 'reason'] } },
    } as any);
    const parsed = extractJsonObject(interaction.output_text ?? '');
    const sources: any[] = []; const seen = new Set<string>();
    for (const step of interaction.steps ?? []) if (step.type === 'model_output') for (const block of step.content ?? []) if (block.type === 'text') for (const ann of block.annotations ?? []) {
      if (ann.type === 'url_citation' && typeof ann.url === 'string' && /^https?:\/\//.test(ann.url) && !seen.has(ann.url)) { seen.add(ann.url); sources.push({ url: ann.url, title: ann.title }); }
    }
    if (!parsed || typeof parsed.matched !== 'boolean') return json({ error: 'Die KI-Antwort konnte nicht ausgewertet werden. Bitte erneut versuchen.' }, 502);
    return json({ matched: parsed.matched, guessedWork: String(parsed.guessedWork ?? ''), reason: String(parsed.reason ?? ''), sources: sources.slice(0, 3) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    const status = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') ? 429 : 502;
    return json({ error: status === 429 ? 'Das Anfrage-Kontingent der KI-Suche ist vorübergehend erreicht.' : 'Die KI-Bildsuche ist derzeit nicht erreichbar. Bitte erneut versuchen.' }, status);
  }
};
export const config = { path: '/api/check-description' };
