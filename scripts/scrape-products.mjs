import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const CANDIDATES = [
  'http://localhost:5173/Ecommerce/',
  'http://localhost:5174/Ecommerce/',
];

async function resolveBaseUrl() {
  const explicit = process.argv[2] || process.env.SCRAPE_URL;
  if (explicit) return explicit;

  for (const candidate of CANDIDATES) {
    try {
      const res = await fetch(candidate, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return candidate;
    } catch {
      // try the next candidate
    }
  }

  throw new Error(
    'No running dev server found. Start it with "npm run dev", or pass a URL: node scripts/scrape-products.mjs <url>'
  );
}

function productsUrl(base) {
  return `${base.endsWith('/') ? base : `${base}/`}#/products`;
}

async function launchBrowser() {
  for (const channel of ['chrome', 'msedge']) {
    try {
      return { browser: await chromium.launch({ channel, headless: true }), channel };
    } catch {
      // fall through to the next channel
    }
  }
  return { browser: await chromium.launch({ headless: true }), channel: 'bundled-chromium' };
}

function csvEscape(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

async function main() {
  const base = await resolveBaseUrl();
  const url = productsUrl(base);
  console.log(`Scraping rendered products from ${url}`);

  const { browser, channel } = await launchBrowser();
  console.log(`Browser: ${channel}`);

  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('[data-product-id]', { timeout: 30000 });

    const products = await page.$$eval('[data-product-id]', (cards) =>
      cards.map((card) => {
        const paragraphs = [...card.querySelectorAll('p')].map((p) => p.textContent?.trim() ?? '');
        const priceText = paragraphs.find((text) => /^rs\.?/i.test(text)) ?? '';
        const ratingText = paragraphs.find((text) => text.includes('⭐')) ?? '';
        const toNumber = (text) => {
          const match = text.replaceAll(',', '').match(/\d+(\.\d+)?/);
          return match ? Number(match[0]) : null;
        };

        return {
          id: Number(card.getAttribute('data-product-id')),
          title: card.querySelector('h3')?.textContent?.trim() ?? '',
          price: toNumber(priceText),
          category: card.getAttribute('data-category') ?? '',
          rating: toNumber(ratingText),
          image: card.querySelector('img')?.getAttribute('src') ?? '',
        };
      })
    );

    if (products.length === 0) {
      throw new Error('No product cards were rendered. Check that the dev server is running and the products API is reachable.');
    }

    const outDir = path.resolve(process.cwd(), 'scrape-output');
    await mkdir(outDir, { recursive: true });

    const jsonPath = path.join(outDir, 'products.json');
    await writeFile(jsonPath, `${JSON.stringify(products, null, 2)}\n`, 'utf8');

    const headers = ['id', 'title', 'price', 'category', 'rating', 'image'];
    const rows = products.map((product) => headers.map((header) => csvEscape(product[header])).join(','));
    const csvPath = path.join(outDir, 'products.csv');
    await writeFile(csvPath, `${[headers.join(','), ...rows].join('\n')}\n`, 'utf8');

    console.log(`Scraped ${products.length} products`);
    console.log(`  JSON: ${jsonPath}`);
    console.log(`  CSV:  ${csvPath}`);
    console.table(products.map(({ id, title, price, category, rating }) => ({ id, title, price, category, rating })));
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(`Scrape failed: ${error.message}`);
  process.exitCode = 1;
});
