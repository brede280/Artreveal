# Meisterwerke – Das Gemälde-Quiz (ArtReveal Classic)

Klassisches Zwei-Spieler-Kunstquiz: Berühmte Gemälde im Goldrahmen nach und nach aufdecken und erraten.

## Lokal starten
`npm install` und `npm run dev`

## Netlify
Build: `npm run build`, Publish: `dist`. Die optionale KI-Beschreibungsprüfung läuft als Netlify Function (`/api/check-description`); dafür in Netlify die Umgebungsvariable `GEMINI_API_KEY` setzen. Ohne Schlüssel läuft das Spiel, nur die KI-Prüfung ist deaktiviert. Der Schlüssel bleibt serverseitig und landet nicht im Browser.
