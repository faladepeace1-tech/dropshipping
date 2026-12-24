import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SERVICE_PAGES,
  getServicePage,
  renderServicesHub,
  renderServicePage,
  serviceSitemapEntries
} from '../service-pages.js';

const SITE = 'https://nexatechds.com';
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BLOG_SLUGS = new Set([
  'how-to-start-dropshipping-with-500-dollars',
  'ai-dropshipping-product-research',
  'best-shopify-apps-for-dropshipping',
  'dropshipping-shipping-times-guide',
  'how-to-get-first-100-customers-dropshipping',
  'dropshipping-product-descriptions',
  'is-dropshipping-still-profitable-2026',
  'dropshipping-refunds-chargebacks-guide',
  'dropshipping-store-setup-cost',
  'best-dropshipping-niches-2026',
  'shopify-vs-woocommerce-dropshipping',
  'how-to-find-winning-products',
  'dropshipping-suppliers-guide',
  'dropshipping-ads-for-beginners',
  'dropshipping-store-seo',
  'dropshipping-store-conversion-rate',
  'done-for-you-dropshipping-store-worth-it',
  'dropshipping-mistakes-beginners'
]);

function graphOf(html) {
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(match, 'page should include JSON-LD');
  const data = JSON.parse(match[1]);
  return Array.isArray(data['@graph']) ? data['@graph'] : [data];
}

function typesOf(html) {
  const types = new Set();
  const visit = (value) => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== 'object') return;
    if (typeof value['@type'] === 'string') types.add(value['@type']);
    Object.values(value).forEach(visit);
  };
  graphOf(html).forEach(visit);
  return types;
}

function canonicalOf(html) {
  return (html.match(/<link rel="canonical" href="([^"]+)"/) || [])[1];
}

function readProjectFile(file) {
  return readFileSync(path.join(PROJECT_ROOT, file), 'utf8');
}

test('service catalogue has unique complete pages and valid internal links', () => {
  assert.equal(SERVICE_PAGES.length, 8);
  const slugs = new Set(SERVICE_PAGES.map(item => item.slug));
  assert.equal(slugs.size, SERVICE_PAGES.length);
  for (const item of SERVICE_PAGES) {
    assert.match(item.slug, /^[a-z0-9-]+$/);
    for (const field of ['name', 'kicker', 'h1', 'metaTitle', 'description', 'lead', 'quickAnswer', 'priceNote', 'turnaround', 'bestFor']) {
      assert.ok(item[field] && String(item[field]).trim(), `${item.slug} missing ${field}`);
    }
    assert.ok(item.deliverables.length >= 4);
    assert.ok(item.includes.length >= 4);
    assert.ok(item.process.length >= 4);
    assert.equal(item.faq.length, 6);
    for (const related of item.related) {
      assert.ok(slugs.has(related), `${item.slug} links to missing related service ${related}`);
    }
    for (const blogSlug of item.blogSlugs) {
      assert.ok(BLOG_SLUGS.has(blogSlug), `${item.slug} links to missing blog post ${blogSlug}`);
    }
    assert.equal(getServicePage(item.slug)?.slug, item.slug);
    assert.equal(getServicePage(item.slug.toUpperCase())?.slug, item.slug);
  }
  assert.equal(getServicePage('not-a-service'), null);
});

test('services hub renders collection, item list, FAQ and site schema', () => {
  const html = renderServicesHub(SITE);
  assert.equal(canonicalOf(html), `${SITE}/services`);
  assert.match(html, /<title>Dropshipping Store Services/);
  assert.match(html, /"@type": "CollectionPage"/);
  assert.match(html, /"@type": "ItemList"/);
  assert.match(html, /"@type": "FAQPage"/);
  assert.match(html, /"@type": "Organization"/);
  assert.match(html, /"@type": "WebSite"/);
  assert.match(html, /"@type": "BreadcrumbList"/);
  const types = typesOf(html);
  for (const type of ['CollectionPage', 'ItemList', 'Service', 'OfferCatalog', 'FAQPage', 'BreadcrumbList', 'Organization', 'WebSite']) {
    assert.ok(types.has(type), `hub missing ${type}`);
  }
  for (const item of SERVICE_PAGES) {
    assert.match(html, new RegExp(`href="/services/${item.slug}"`));
  }
  assert.match(html, /href="\/tools"/);
  assert.match(html, /href="\/pricing"/);
  assert.doesNotMatch(html, /saheednexatech@gmail\.com/i);
  assert.doesNotMatch(html, /No reviews uploaded yet/i);
});

test('every service page renders unique metadata, offer schema and internal links', () => {
  for (const item of SERVICE_PAGES) {
    const html = renderServicePage(item, SITE);
    assert.equal(canonicalOf(html), `${SITE}/services/${item.slug}`);
    assert.match(html, new RegExp(`<title>${item.metaTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</title>`));
    assert.match(html, new RegExp(`<meta name="description" content="${item.description.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">`));
    const types = typesOf(html);
    for (const type of ['WebPage', 'BreadcrumbList', 'Service', 'OfferCatalog', 'Product', 'AggregateOffer', 'FAQPage', 'Organization', 'WebSite']) {
      assert.ok(types.has(type), `${item.slug} missing ${type}`);
    }
    const graph = graphOf(html);
    const faq = graph.find(node => node['@type'] === 'FAQPage');
    assert.equal(faq.mainEntity.length, 6);
    const service = graph.find(node => node['@type'] === 'Service');
    assert.equal(service.provider['@id'], `${SITE}/#organization`);
    assert.equal(service.hasOfferCatalog.itemListElement.length, 3);
    const product = graph.find(node => node['@type'] === 'Product');
    assert.equal(product.offers.offerCount, 3);
    assert.equal(product.offers.lowPrice, '{{starterPriceNum}}');
    assert.match(html, /<h1 class="nx-h1">/);
    assert.match(html, /href="\/messages"/);
    assert.match(html, /href="\/pricing"/);
    assert.match(html, /href="\/tools"/);
    for (const related of item.related) {
      assert.match(html, new RegExp(`href="/services/${related}"`));
    }
    for (const blogSlug of item.blogSlugs) {
      assert.match(html, new RegExp(`href="/blog/${blogSlug}"`));
    }
    assert.doesNotMatch(html, /saheednexatech@gmail\.com/i);
    assert.doesNotMatch(html, /undefined/);
  }
});

test('service sitemap entries include the hub and all service pages exactly once', () => {
  const entries = serviceSitemapEntries();
  assert.equal(entries.length, SERVICE_PAGES.length + 1);
  const locs = entries.map(entry => entry.loc);
  assert.equal(new Set(locs).size, locs.length);
  assert.ok(locs.includes('/services'));
  for (const item of SERVICE_PAGES) {
    assert.ok(locs.includes('/services/' + item.slug));
  }
  for (const entry of entries) {
    assert.match(entry.loc, /^\/services(?:\/[a-z0-9-]+)?$/);
    assert.match(entry.lastmod, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test('tools page and server wiring expose calculators, Trustpilot and cleaned contact details', () => {
  const tools = readProjectFile('public/tools.html');
  const toolsTypes = typesOf(tools);
  for (const type of ['WebPage', 'BreadcrumbList', 'Organization', 'WebSite', 'WebApplication', 'FAQPage']) {
    assert.ok(toolsTypes.has(type), `tools missing ${type}`);
  }
  assert.match(tools, /id="profit-calculator"/);
  assert.match(tools, /id="roas-calculator"/);
  assert.match(tools, /id="budget-calculator"/);
  assert.match(tools, /"@type": "WebApplication"/);
  assert.match(tools, /"@type": "FAQPage"/);
  assert.match(tools, /href="\/services"/);
  assert.match(tools, /href="\/pricing"/);
  assert.doesNotMatch(tools, /saheednexatech@gmail\.com/i);
  assert.doesNotMatch(tools, /No reviews uploaded yet/i);

  const server = readProjectFile('server.js');
  assert.match(server, /app\.get\('\/services'/);
  assert.match(server, /app\.get\('\/services\/:slug'/);
  assert.match(server, /app\.get\('\/tools'/);
  assert.match(server, /serviceSitemapEntries\(\)/);
  assert.match(server, /TRUSTPILOT_BUSINESS_UNIT_ID = 'b3oK9myRNz8iUn4a'/);
  assert.match(server, /invitejs\.trustpilot\.com\/tp\.min\.js/);
  assert.doesNotMatch(server, /saheednexatech@gmail\.com/i);

  const index = readProjectFile('public/index.html');
  assert.match(index, /b3oK9myRNz8iUn4a/);
  assert.doesNotMatch(index, /saheednexatech@gmail\.com/i);
  assert.doesNotMatch(index, /No reviews uploaded yet/i);
  assert.doesNotMatch(index, /Your browser is too old/);
});

test('redesigned public pages use the navy and red brand palette', () => {
  const css = readProjectFile('public/css/redesign.css');
  assert.match(css, /--nx-paper:#FFFFFF;/);
  assert.match(css, /--nx-ink:#0F183D;/);
  assert.match(css, /--nx-accent:#C8323E;/);
  assert.match(css, /--nx-accent-deep:#A92732;/);
  assert.match(css, /--nx-footer:#0F183D;/);
  for (const legacy of ['#F7F3EA', '#F1EADD', '#A84E2A', '#8C3F20', '#2B241C', '#241D16']) {
    assert.ok(!css.includes(legacy), `redesign.css still contains warm palette value ${legacy}`);
  }
});
