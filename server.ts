import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

interface DescriptionCheckBody {
  description?: unknown;
  targetTitle?: unknown;
  targetArtist?: unknown;
  targetYear?: unknown;
}

interface SourceCitation {
  url: string;
  title?: string;
}

function extractJsonObject(raw: string): {
  matched?: boolean;
  guessedWork?: string;
  reason?: string;
} | null {
  const trimmed = raw.trim();
  const candidates = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const braceStart = trimmed.indexOf('{');
  const braceEnd = trimmed.lastIndexOf('}');
  if (braceStart >= 0 && braceEnd > braceStart) {
    candidates.push(trimmed.slice(braceStart, braceEnd + 1));
  }
  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c) as unknown;
      if (parsed && typeof parsed === 'object') {
        return parsed as { matched?: boolean; guessedWork?: string; reason?: string };
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.post('/api/check-description', async (req, res) => {
    const body = (req.body ?? {}) as DescriptionCheckBody;
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const targetTitle = typeof body.targetTitle === 'string' ? body.targetTitle.trim() : '';
    const targetArtist = typeof body.targetArtist === 'string' ? body.targetArtist.trim() : '';
    const targetYear = typeof body.targetYear === 'string' ? body.targetYear.trim() : '';

    if (description.length < 8) {
      res.status(400).json({
        error: 'Bitte beschreibe das Gemälde etwas ausführlicher (mindestens 8 Zeichen).',
      });
      return;
    }
    if (description.length > 600 || !targetTitle || !targetArtist) {
      res.status(400).json({ error: 'Ungültige Anfrageparameter.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Der KI-Prüfdienst ist aktuell nicht konfiguriert (GEMINI_API_KEY fehlt).',
      });
      return;
    }

    try {
      const prompt = [
        'Du bist ein fairer, strenger Schiedsrichter in einem deutschen Kunstquiz.',
        'Ein Spieler kennt weder den Namen des Malers noch den Titel und beschreibt stattdessen das gesuchte Gemälde:',
        `Beschreibung des Spielers: "${description}"`,
        '',
        'Recherchiere mit der Google-Suche anhand dieser Beschreibung, welches bekannte Gemälde dazu passt.',
        'Vergleiche anschließend, ob die Beschreibung eindeutig und treffend genug ist, um genau dieses Zielgemälde zu identifizieren:',
        `- Titel: ${targetTitle}`,
        `- Maler: ${targetArtist}`,
        targetYear ? `- Jahr: ${targetYear}` : '',
        '',
        'Regeln:',
        '- Setze "matched": true NUR, wenn die Beschreibung wirklich charakteristische Merkmale dieses Gemäldes nennt, sodass man es per Websuche erkennen kann (nicht bloß "schönes altes Bild", "viel Blau" oder "ein Gesicht").',
        '- Setze "matched": false, wenn die Beschreibung zu vage ist oder ein anderes Werk beschreibt.',
        '- Gib "guessedWork" als den wahrscheinlichsten gefundenen Werktitel (und Maler) an.',
        '- Gib "reason" als einen knappen, klaren deutschen Satz zurück.',
      ]
        .filter(Boolean)
        .join('\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: prompt,
        tools: [{ type: 'google_search' }],
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              matched: {
                type: 'boolean',
                description: 'True only if the description accurately identifies the target painting.',
              },
              guessedWork: {
                type: 'string',
                description: 'The artwork title and artist matched from the description search.',
              },
              reason: {
                type: 'string',
                description: 'One concise German sentence explaining the decision.',
              },
            },
            required: ['matched', 'guessedWork', 'reason'],
          },
        },
      });

      const rawText = interaction.output_text ?? '';
      const parsed = extractJsonObject(rawText);

      // Extract grounded web citations for display in the UI
      const sourcesMap = new Map<string, SourceCitation>();
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (
                  ann.type === 'url_citation' &&
                  typeof ann.url === 'string' &&
                  isSafeHttpUrl(ann.url) &&
                  !sourcesMap.has(ann.url)
                ) {
                  sourcesMap.set(ann.url, {
                    url: ann.url,
                    title: typeof ann.title === 'string' ? ann.title : undefined,
                  });
                }
              }
            }
          }
        }
      }

      if (!parsed || typeof parsed.matched !== 'boolean') {
        res.status(502).json({
          error: 'Die KI-Antwort konnte nicht ausgewertet werden. Bitte erneut versuchen.',
        });
        return;
      }

      res.json({
        matched: parsed.matched,
        guessedWork: typeof parsed.guessedWork === 'string' ? parsed.guessedWork : '',
        reason:
          typeof parsed.reason === 'string' && parsed.reason.trim()
            ? parsed.reason.trim()
            : parsed.matched
              ? 'Die Beschreibung trifft auf dieses Gemälde zu.'
              : 'Die Beschreibung reicht nicht aus, um das Gemälde eindeutig zu erkennen.',
        sources: Array.from(sourcesMap.values()).slice(0, 3),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unbekannter Fehler';
      const status = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') ? 429 : 502;
      res.status(status).json({
        error:
          status === 429
            ? 'Das Anfrage-Kontingent der KI-Suche ist vorübergehend erreicht.'
            : 'Die KI-Bildsuche ist derzeit nicht erreichbar. Bitte erneut versuchen.',
      });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Meisterwerke server listening on http://localhost:${PORT}`);
  });
}

void startServer();
