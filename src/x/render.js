// Turns a card (see card.js) into HTML, and into a 2400x1350 PNG with a headless browser.
// The browser (Playwright) is only needed by "render"; everything else in this folder runs without it.

import { readFileSync } from 'node:fs';

// The typefaces travel with the code (assets/fonts), so a picture looks the same on every machine that builds it.
const FACES = [['Inter', 400, 'inter-latin-400-normal.woff2', 'woff2'], ['Inter', 500, 'inter-latin-500-normal.woff2', 'woff2'], ['Inter', 600, 'inter-latin-600-normal.woff2', 'woff2'], ['Ledger Serif', 700, 'DejaVuSerif-Bold.ttf', 'truetype']];
let fontCss = null;
function fonts() {
  if (fontCss !== null) return fontCss;
  fontCss = FACES.map(([family, weight, file, format]) => {
    try {
      const data = readFileSync(new URL(`../../assets/fonts/${file}`, import.meta.url)).toString('base64');
      return `@font-face{font-family:"${family}";font-weight:${weight};font-style:normal;src:url(data:font/${format === 'woff2' ? 'woff2' : 'ttf'};base64,${data}) format("${format}")}`;
    } catch { return ''; } // a missing file falls back to the machine's own fonts
  }).join('');
  return fontCss;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const TONE = { good: '#4fd1a5', warn: '#f2b56b', plain: '#e8ecf2' };

export function cardHtml(card) {
  const whole = card.headline.join(' ');
  const i = card.accent ? whole.indexOf(card.accent) : -1;
  const headline = i < 0 ? esc(whole) : `${esc(whole.slice(0, i))}<em>${esc(card.accent)}</em>${esc(whole.slice(i + card.accent.length))}`;
  const tiles = (card.tiles ?? []).map((t) => `
    <section class="tile">
      <h2>${esc(t.heading)}</h2>
      ${t.body ? `<p class="prose">${esc(t.body)}</p>` : ''}
      ${(t.rows ?? []).map(([k, v]) => `<div class="row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}
      ${t.big ? `<div class="big"><span class="label">${esc(t.big.label)}</span><span class="value" style="color:${TONE[t.big.tone] ?? TONE.plain}">${esc(t.big.value)}</span></div>` : ''}
    </section>`).join('');
  const body = card.body ? `<p class="lead">${esc(card.body)}</p>` : '';
  // Two rows a panel is the normal picture: type large enough to read in a phone's feed without opening it.
  // A panel with more rows falls back to the smaller type so nothing is pushed into the footer.
  const dense = (card.tiles ?? []).some((t) => (t.rows ?? []).length > 2);
  return `<!doctype html><html><head><meta charset="utf-8"><style>${fonts()}
    html,body{margin:0;background:#1f2430}
    .card{position:relative;width:2400px;height:1350px;box-sizing:border-box;padding:96px 128px 96px 156px;background:#262c3a;color:#e8ecf2;font-family:Inter,"Inter Display","Helvetica Neue",Arial,sans-serif;overflow:hidden}
    .card:before{content:"";position:absolute;left:0;top:0;bottom:0;width:28px;background:#4fd1a5}
    .eyebrow{font-size:38px;letter-spacing:.14em;text-transform:uppercase;color:#9aa4b5;font-weight:600}
    h1{font-family:"Ledger Serif","DejaVu Serif",Georgia,serif;font-weight:700;font-size:88px;line-height:1.18;margin:28px 0 64px;letter-spacing:-.01em;max-width:2116px;text-wrap:balance}
    h1 em{font-style:normal;color:#4fd1a5}
    .tiles{display:grid;grid-template-columns:1fr 1fr;gap:64px}
    .lead{font-size:64px;line-height:1.5;color:#dfe4ec;max-width:2000px;margin:24px 0 0}
    .prose{font-size:40px;line-height:1.45;color:#e8ecf2;margin:0;display:-webkit-box;-webkit-line-clamp:8;-webkit-box-orient:vertical;overflow:hidden}
    .tile{background:#323a4b;border-radius:28px;padding:48px 56px 52px}
    .tile h2{margin:0 0 22px;font-size:40px;font-weight:600;color:#c8cfdb}
    .row{display:flex;justify-content:space-between;gap:40px;font-size:44px;padding:20px 0;border-bottom:2px solid #41495b;color:#c8cfdb}
    .row b{white-space:nowrap}
    .row:last-of-type{border-bottom:0}
    .row b{font-weight:500;color:#e8ecf2}
    .big{display:flex;justify-content:space-between;align-items:flex-end;margin-top:36px}
    .big{gap:40px}
    .big .value{white-space:nowrap;flex-shrink:0}
    .big .label{font-size:42px;color:#c8cfdb}
    .big .value{font-family:"Ledger Serif","DejaVu Serif",Georgia,serif;font-size:118px;font-weight:700;line-height:1}
    .roomy .eyebrow{font-size:40px}
    .roomy .tile{padding:48px 56px 50px}
    .roomy .tile h2{font-size:46px;margin:0 0 20px}
    .roomy .row{font-size:54px;padding:20px 0}
    .roomy .prose{font-size:46px;-webkit-line-clamp:7}
    .roomy .big{margin-top:34px}
    .roomy .big .label{font-size:48px}
    .roomy .big .value{font-size:140px}
    .footer{position:absolute;left:156px;right:128px;bottom:84px;display:flex;justify-content:space-between;align-items:baseline;font-size:40px;color:#9aa4b5}
    .footer .brand{font-family:"Ledger Serif","DejaVu Serif",Georgia,serif;font-size:56px;font-weight:700;color:#e8ecf2}
    .footer .brand em{font-style:normal;color:#4fd1a5}
  </style></head><body><div class="card${dense ? '' : ' roomy'}">
    <div class="eyebrow">${esc(card.eyebrow)}</div>
    <h1>${headline}</h1>
    ${body}
    <div class="tiles">${tiles}</div>
    <div class="footer"><span class="brand">Subnet <em>Ledger</em></span><span>${esc(card.footer)}</span></div>
  </div></body></html>`;
}

export async function renderCardPng(card, outPath) {
  // PLAYWRIGHT_MODULE lets a machine point at a Playwright that is installed somewhere else.
  const pw = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
  const chromium = pw.chromium ?? pw.default?.chromium;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 2400, height: 1350 }, deviceScaleFactor: 1 });
    await page.setContent(cardHtml(card), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    // A long headline must never push the panels into the footer: shrink the headline first, then fall back to the smaller panel type.
    await page.evaluate(() => {
      const card = document.querySelector('.card');
      const fits = () => document.querySelector('.tiles').getBoundingClientRect().bottom <= document.querySelector('.footer').getBoundingClientRect().top - 44;
      const h1 = document.querySelector('h1');
      for (let size = 88; !fits() && size > 68; size -= 4) h1.style.fontSize = `${size - 4}px`;
      if (!fits()) card.classList.remove('roomy');
    });
    await page.screenshot({ path: outPath, clip: { x: 0, y: 0, width: 2400, height: 1350 } });
  } finally {
    await browser.close();
  }
}
