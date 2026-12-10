#!/usr/bin/env node
/**
 * Builds the "Languages" card for the profile README.
 *
 * Reads every public, non-fork repository the user owns through the GitHub
 * GraphQL API, adds up the bytes per language, and writes an animated SVG in
 * the portfolio's style. Runs in GitHub Actions with the built-in
 * GITHUB_TOKEN; no dependencies (Node 20+).
 *
 *   node scripts/languages.mjs --user beingsv --out dist/languages.svg
 *   node scripts/languages.mjs --fixture sample.json --out preview.svg   # offline
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { DISPLAY_WOFF2, MONO_WOFF2 } from "./fonts.mjs";

// ---- tweak these -----------------------------------------------------------
/** Languages to leave out (markup and generated files can swamp real code). */
const EXCLUDE = new Set(["HTML", "Jupyter Notebook"]);
/** How many languages get their own row; the rest are grouped as "Other". */
const MAX_LANGUAGES = 6;
/** Accent ramp, strongest first, then the "Other" grey. */
const RAMP = ["#D4FF3A", "#B3D92F", "#93B426", "#738E1D", "#556915", "#3B4A0F"];
const OTHER = "#3A3A36";
// -----------------------------------------------------------------------------

const C = { ink: "#0B0B0C", line: "#262624", text: "#EDEDE8", muted: "#9A9A93", faint: "#8A8A83", accent: "#D4FF3A" };

const QUERY = `
query ($login: String!, $after: String) {
  user(login: $login) {
    repositories(ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, first: 100, after: $after) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name } }
        }
      }
    }
  }
}`;

async function fetchRepos(login, token) {
  const repos = [];
  let after = null;
  let total = 0;
  for (let page = 0; page < 10; page++) {
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "profile-languages-card" },
      body: JSON.stringify({ query: QUERY, variables: { login, after } }),
    });
    if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
    const { data, errors } = await res.json();
    if (errors?.length) throw new Error(errors.map((e) => e.message).join("; "));
    const conn = data.user.repositories;
    total = conn.totalCount;
    repos.push(...conn.nodes);
    if (!conn.pageInfo.hasNextPage) break;
    after = conn.pageInfo.endCursor;
  }
  return { total, repos };
}

function summarise({ total, repos }) {
  const bytes = new Map();
  for (const repo of repos) {
    for (const { size, node } of repo.languages.edges) {
      if (EXCLUDE.has(node.name)) continue;
      bytes.set(node.name, (bytes.get(node.name) ?? 0) + size);
    }
  }
  const sorted = [...bytes].sort((a, b) => b[1] - a[1]);
  const sum = sorted.reduce((n, [, s]) => n + s, 0) || 1;
  const top = sorted.slice(0, MAX_LANGUAGES).map(([name, size], i) => ({ name, share: size / sum, color: RAMP[i] }));
  const rest = sorted.slice(MAX_LANGUAGES).reduce((n, [, s]) => n + s, 0);
  if (rest > 0) top.push({ name: "Other", share: rest / sum, color: OTHER });
  return { total, languages: top };
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const pct = (share) => (share >= 0.095 ? Math.round(share * 100) : (share * 100).toFixed(1)) + "%";

function render({ total, languages }, updated) {
  const W = 1200;
  const pad = 56;
  const barY = 196;
  const barW = W - pad * 2;
  const cols = 3;
  const colW = barW / cols;
  const rows = Math.ceil(languages.length / cols);
  const legendY = 268;
  const H = legendY + rows * 48 + 36;
  const lead = languages[0]?.name ?? "—";

  let x = pad;
  const segments = languages
    .map((l, i) => {
      const w = Math.max(l.share * barW, 2);
      const seg = `<rect class="seg" style="animation-delay:${0.25 + i * 0.12}s" x="${x.toFixed(1)}" y="${barY}" width="${w.toFixed(1)}" height="16" fill="${l.color}"/>`;
      x += w;
      return seg;
    })
    .join("");

  const legend = languages
    .map((l, i) => {
      const cx = pad + (i % cols) * colW;
      const cy = legendY + Math.floor(i / cols) * 48;
      return `<g class="leg" style="animation-delay:${0.5 + i * 0.07}s">
<rect x="${cx}" y="${cy - 12}" width="12" height="12" rx="3" fill="${l.color}"/>
<text x="${cx + 24}" y="${cy}" class="sg" font-size="19" fill="${C.text}">${esc(l.name)}</text>
<text x="${cx + colW - 28}" y="${cy}" text-anchor="end" class="mono" font-size="14" fill="${C.faint}">${pct(l.share)}</text>
</g>`;
    })
    .join("");

  const style = `@font-face{font-family:'SG';font-weight:300 700;src:url(data:font/woff2;base64,${DISPLAY_WOFF2}) format('woff2')}
@font-face{font-family:'JBM';font-weight:100 800;src:url(data:font/woff2;base64,${MONO_WOFF2}) format('woff2')}
.sg{font-family:'SG',ui-sans-serif,system-ui,sans-serif}.mono{font-family:'JBM',ui-monospace,Menlo,monospace}
@keyframes grow{from{transform:scaleX(0)}to{transform:none}}
@keyframes fade{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
.seg{transform-box:fill-box;transform-origin:left center;animation:grow .9s cubic-bezier(.2,.8,.2,1) both}
.leg{animation:fade .6s both}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t">
<title id="t">Languages across ${total} public repos: ${esc(languages.map((l) => `${l.name} ${pct(l.share)}`).join(", "))}</title>
<style>${style}</style>
<defs><clipPath id="card"><rect width="${W}" height="${H}" rx="24"/></clipPath><clipPath id="bar"><rect x="${pad}" y="${barY}" width="${barW}" height="16" rx="8"/></clipPath></defs>
<g clip-path="url(#card)">
<rect width="${W}" height="${H}" fill="${C.ink}"/>
<text x="${pad}" y="80" class="mono" font-size="13" letter-spacing="1.3" fill="${C.accent}">( LANGUAGES )</text>
<text x="${W - pad}" y="80" text-anchor="end" class="mono" font-size="13" letter-spacing="0.4" fill="${C.faint}">across ${total} public repos · updated ${updated}</text>
<text x="${pad}" y="152" class="sg" font-size="52" font-weight="700" letter-spacing="-2.4" fill="${C.text}">Mostly ${esc(lead)}<tspan fill="${C.accent}">.</tspan></text>
<rect x="${pad}" y="${barY}" width="${barW}" height="16" rx="8" fill="#1A1A18"/>
<g clip-path="url(#bar)">${segments}</g>
${legend}
</g>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="24" fill="none" stroke="${C.line}"/>
</svg>
`;
}

const { values } = parseArgs({
  options: {
    user: { type: "string", default: process.env.GITHUB_REPOSITORY_OWNER },
    out: { type: "string", default: "dist/languages.svg" },
    fixture: { type: "string" },
  },
});

const data = values.fixture
  ? JSON.parse(await readFile(values.fixture, "utf8"))
  : await fetchRepos(values.user, process.env.GITHUB_TOKEN ?? (() => { throw new Error("GITHUB_TOKEN is not set"); })());

const updated = new Date().toISOString().slice(0, 10);
await mkdir(dirname(values.out), { recursive: true });
await writeFile(values.out, render(summarise(data), updated));
console.log(`Wrote ${values.out}`);
