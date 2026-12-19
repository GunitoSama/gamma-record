// Renders the share images (the picture X, Slack and others show under a link to the site).
// X lays its title caption ("Subnet Ledger purchases") over the bottom-left of the picture,
// so everything that matters sits in the top two thirds and the bottom quarter stays empty.
//   PLAYWRIGHT_MODULE=/path/to/playwright/index.js node scripts/share-images.mjs
import { writeFileSync } from 'node:fs';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const MARK = `<svg width="180" height="120" viewBox="0 0 180 120" aria-hidden="true">
  <circle cx="24" cy="18" r="14" fill="#4fd1a5"/><rect x="56" y="4" width="124" height="28" rx="14" fill="#eef1f5"/>
  <circle cx="24" cy="60" r="14" fill="#9aa4b5"/><rect x="56" y="46" width="80" height="28" rx="14" fill="#9aa4b5"/>
  <circle cx="24" cy="102" r="14" fill="#9aa4b5"/><rect x="56" y="88" width="104" height="28" rx="14" fill="#9aa4b5"/>
</svg>`;

const page = (inner) => `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;background:#2b3240}
  .card{position:relative;width:1200px;height:630px;box-sizing:border-box;padding:56px 72px 0 96px;background:#2b3240;color:#eef1f5;font-family:Inter,"Helvetica Neue",Arial,sans-serif;overflow:hidden}
  .card:before{content:"";position:absolute;left:0;top:0;bottom:0;width:20px;background:#4fd1a5}
  .serif{font-family:"Source Serif 4","Source Serif Pro",Georgia,"DejaVu Serif","Liberation Serif",serif;font-weight:700}
  .serif em{font-style:normal;color:#4fd1a5}
  .brand{font-size:92px;line-height:1;margin:48px 0 28px}
  .brand.small{font-size:44px;margin:0}
  .tag{font-size:38px;line-height:1.3;color:#eef1f5;margin:0}
  .soft{font-size:26px;color:#9aa4b5;margin:14px 0 0}
  .head{display:flex;align-items:center;gap:28px}
  .head svg{width:84px;height:56px}
  .h{font-size:62px;line-height:1.15;margin:44px 0 24px;max-width:1000px;text-wrap:balance}
  .sub{font-size:30px;line-height:1.4;color:#c8cfdb;margin:0;max-width:960px}
</style></head><body><div class="card">${inner}</div></body></html>`;

// Front page: same picture as before, text kept in the top 70%.
const home = page(`
  ${MARK}
  <div class="brand serif">Subnet <em>Ledger</em></div>
  <p class="tag">An independent buyer's record of Bittensor.</p>
  <p class="soft">Self-funded · no sponsors · Gamma spending read from the chain every day</p>`);

// Purchases page: what the page holds, in words a reader of an X card can take in at a glance.
const purchases = page(`
  <div class="head">${MARK.replace('width="180" height="120"', 'width="84" height="56"')}<div class="brand small serif">Subnet <em>Ledger</em></div></div>
  <h1 class="h serif">Every purchase we make <em>with Gamma</em>.</h1>
  <p class="sub">What it cost, what arrived, and whether the charge matched the price list. Paid from our own wallet, published with dates.</p>`);

const pw = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const chromium = pw.chromium ?? pw.default?.chromium;
const browser = await chromium.launch();
try {
  for (const [file, html] of [['assets/og.png', home], ['assets/og-purchases.png', purchases]]) {
    const p = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
    await p.setContent(html, { waitUntil: 'load' });
    await p.screenshot({ path: file, clip: { x: 0, y: 0, width: 1200, height: 630 } });
    console.log('wrote', file);
  }
} finally {
  await browser.close();
}
