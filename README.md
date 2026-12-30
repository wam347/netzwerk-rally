# Netzwerk-Rallye
Kooperatives Multiplayer-Lernspiel zu ARP, DNS, DHCP, ICMP und SNTP.
Alle Missionen spielen im Firmennetz der „Bäckerei Sonne“.

## Funktionen
- Teamspiel: Alle geben denselben Raumcode ein, der erste Spieler startet.
- Pro Frage ist eine Person mit einer Rolle dran (Laptop, Router, Drucker …). **Alle sehen die Antworten**, nur die aktive Person klickt.
- Richtig im 1. Versuch: 10 Punkte, im 2. Versuch: 5 Punkte. **Nach 2 Fehlern** zeigt das Spiel die Lösung.
- Nach jeder Frage: **Erklärung zu allen Antworten** (warum richtig, warum falsch). Weiter klickt die aktive Person oder die Spielleitung.
- **Lexikon** mit allen Fachbegriffen, nach Mission filterbar und durchsuchbar.
- **Anleitung** in einfacher Sprache auf der Startseite und über „❓“.
- **Sprachen** (pro Spieler wählbar): Deutsch, Englisch, Deutsch + Ukrainisch, Deutsch + Türkisch.
- **Chat** pro Raum.

## Spielmodi (Auswahl durch die Spielleitung in der Lobby)
- **👥 Team:** gemeinsam, pro Frage antwortet eine Person (siehe oben).
- **⚡ Wettbewerb:** alle beantworten dieselbe Frage gleichzeitig, mit Zeitlimit (20, 30 oder 60 s).
  Richtig: Platz 1 = 10, Platz 2 = 8, Platz 3 = 6, danach 5 Punkte. Jede falsche Antwort: −3 Punkte, nach 2 Fehlern ist man für diese Frage raus.
  Wenn alle fertig sind oder die Zeit abläuft, folgt die Auflösung mit Erklärungen, Ergebnistabelle und „gewählt von“. Rangliste live und am Ende.

## Direkt zu einer Mission
`?mission=dns` an der Adresse: Ein neuer Raum spielt nur diese Mission. Mehrere gehen mit Komma, z. B. `?mission=arp,dns`.
Kennungen: `dhcp`, `arp`, `dns`, `icmp`, `sntp`. Ohne Angabe laufen alle fünf. So öffnen die Seiten in Heft gleich das passende Thema.

## Start
- Lokal: `npm install && npm start` → http://localhost:3000
- Docker / Portainer-Stack: `docker compose up -d --build` → http://SERVER:3021

## Inhalte anpassen
- `missions.js` – Missionen und Fragen. `opts[0]` ist immer die richtige Antwort (wird gemischt angezeigt). Jede Antwort hat eine Erklärung `why`.
- `glossary.js` – Lexikon-Einträge. Die Zuordnung zu Missionen steht in `missions.js` unter `lex`.
- `public/i18n.js` – Oberflächentexte und Anleitung.
- Texte: `L(deutsch, englisch, ukrainisch, türkisch)`; ein einfacher String gilt für alle Sprachen.
