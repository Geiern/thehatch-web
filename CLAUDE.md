# thehatch.no – instruks for Claude Code

Statisk produktside for appen The Hatch (Streaking Caddis AS), servert av GitHub Pages. Ingen byggesteg: HTML, `style.css` og `img/`. Snakk norsk med Geir; kode og commit-meldinger på engelsk.

## Kvalitetskontroll før hver PR

| Hvem | Hva | Kommando |
|---|---|---|
| **Murphy** (funksjonspoliti, skill `murphy`) | Innholdsregler, lenker, bilder og hovedflytene på mobil | `node tools/funksjonspoliti.js` (`--bare=ord` for enkelttester) |
| **Chanel** (designpoliti, skill `chanel`) | Mobilskjermbilder, trykkflater, kontrast, tekststørrelse, overløp | `node tools/designpoliti.js` |

- Begge krever Playwright: `npm i --no-save playwright@1` og `npx playwright install chromium`. All nettrafikk utenom den lokale serveren blokkeres, så kjøringene er gratis.
- Murphy kjører også i GitHub Actions på hver PR (`.github/workflows/funksjonspoliti.yml`).
- Chanel vurderer mot `docs/designprofil.md`. Rett alle «Må» og «Bør», kjør på nytt til målingene er rene.
- Ny side: legg den i `PAGES` i `tools/lib/nettsted.js`, så dekker begge kontrollene den.
- Resultater i prosjektet: `/mnt/project-files/designpoliti/<dato>/` og `/mnt/project-files/funksjonspoliti/<dato>/`.

## Regler

- Bare `@streaking-caddis.no`-adresser. Aldri Geirs personlige adresse, aldri Exsitec.
- «Værvarsel fra MET Norway», aldri «Yr». Betaen starter 20. mai 2027.
- Gemini (gemini-assistent) lager illustrasjoner. Geir godkjenner alle illustrasjoner.
