# thehatch.no

Product site for The Hatch, a personal fishing log for fly fishers in Norway. Static HTML served by GitHub Pages at https://thehatch.no.

Owned by Streaking Caddis AS.

## Quality checks

Before each PR (needs `npm i --no-save playwright@1` and `npx playwright install chromium`):

- `node tools/funksjonspoliti.js` – Murphy: content rules, links, images and main flows on mobile. Also runs in GitHub Actions.
- `node tools/designpoliti.js` – Chanel: mobile screenshots and measurements against `docs/designprofil.md`.
