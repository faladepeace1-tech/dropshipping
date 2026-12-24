import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  COUNTRY_GUIDES,
  COUNTRY_GUIDE_COUNT,
  COUNTRY_GUIDE_PAGE_SIZE,
  REVIEWED_COUNTRY_GUIDE_COUNT,
  countryGuidePageCount,
  getCountryGuide,
  isCountryIndexable,
  isReviewedGuideContent,
  renderCountryGuide,
  renderCountryGuideGone,
  renderCountryHub,
  renderReviewedCountryGuide,
  reviewedCountryGuideSitemapEntries
} from '../country-guides.js';

const SITE = 'https://nexatechds.com';
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function robotsOf(html){
  return (html.match(/<meta name="robots" content="([^"]+)"/) || [])[1];
}

function canonicalOf(html){
  return (html.match(/<link rel="canonical" href="([^"]+)"/) || [])[1];
}

function guideLinks(html){
  return [...html.matchAll(/href="\/blog\/how-to-start-dropshipping-in-([^"]+)"/g)].map(match => match[1]);
}

function aToZLinks(html){
  const list = html.match(/<ul class="country-index" role="list">([\s\S]*?)<\/ul>/);
  assert.ok(list, 'main A-Z country list should render');
  return guideLinks(list[1]);
}

test('country hub lists only the 12 reviewed countries on one page', () => {
  const pages = countryGuidePageCount();
  assert.equal(COUNTRY_GUIDE_COUNT, 194);
  assert.equal(COUNTRY_GUIDE_PAGE_SIZE, 24);
  assert.equal(REVIEWED_COUNTRY_GUIDE_COUNT, 12);
  assert.equal(pages, 1);

  const html = renderCountryHub(SITE);
  const links = aToZLinks(html);
  assert.equal(links.length, REVIEWED_COUNTRY_GUIDE_COUNT);
  assert.equal(new Set(links).size, REVIEWED_COUNTRY_GUIDE_COUNT);
  assert.deepEqual(links, [...links].sort());
  for(const slug of links) assert.equal(isCountryIndexable(slug), true);
  for(const country of COUNTRY_GUIDES){
    if(!isCountryIndexable(country.slug)) assert.equal(links.includes(country.slug), false);
  }
  assert.equal(canonicalOf(html), `${SITE}/blog/countries`);
  assert.equal(robotsOf(html), 'index,follow,max-image-preview:large');
  assert.match(html, /"@type":"CollectionPage"/);
  assert.match(html, /"@type":"ItemList"/);
  assert.match(html, /"numberOfItems":12/);
  assert.doesNotMatch(html, /class="country-pagination"/);
  assert.doesNotMatch(html, /rel="next"/);
  assert.throws(() => renderCountryHub(SITE, { page: 0 }), RangeError);
  assert.throws(() => renderCountryHub(SITE, { page: pages + 1 }), RangeError);
});

test('unreviewed country pages return a gone noindex page with no guide content', () => {
  const unreviewed = COUNTRY_GUIDES.find(country => !isCountryIndexable(country.slug));
  assert.ok(unreviewed, 'fixture should include an unreviewed country');
  const html = renderCountryGuide(unreviewed, SITE);
  assert.equal(robotsOf(html), 'noindex,follow');
  assert.equal(canonicalOf(html), `${SITE}/blog/how-to-start-dropshipping-in-${unreviewed.slug}`);
  assert.equal(guideLinks(html).length, 0);
  assert.doesNotMatch(html, /"@type":"BlogPosting"/);
  assert.doesNotMatch(html, /"@type":"FAQPage"/);
  assert.doesNotMatch(html, /"@type":"CollectionPage"/);
  assert.match(html, /Guide unavailable/);
  assert.match(html, /No reviewed guide for/);
  assert.match(html, /source-cited/);
  assert.equal(renderCountryGuideGone(unreviewed, SITE), html);
});

test('review gate requires reviewed status, dates, reviewer, sources and unique sections', () => {
  const sources = [
    { title: 'Tax authority', publisher: 'Government', url: 'https://example.gov/tax', accessedAt: '2026-12-19' },
    { title: 'Central bank', publisher: 'Government', url: 'https://example.gov/payments', accessedAt: '2026-12-19' },
    { title: 'Postal service', publisher: 'Government', url: 'https://example.gov/delivery', accessedAt: '2026-12-19' }
  ];
  const valid = {
    status: 'reviewed',
    title: 'How to Start Dropshipping in Testland',
    description: 'A reviewed country guide.',
    publishedAt: '2026-11-14',
    reviewedAt: '2026-12-19',
    reviewer: 'Test Reviewer',
    sources,
    sections: [{ heading: 'Local payments', paragraphs: ['A unique local payments paragraph.'] }]
  };
  assert.equal(isReviewedGuideContent(valid), true);
  assert.equal(isReviewedGuideContent({ ...valid, status: 'draft' }), false);
  assert.equal(isReviewedGuideContent({ ...valid, reviewer: '' }), false);
  assert.equal(isReviewedGuideContent({ ...valid, reviewedAt: '2026-11-01' }), false);
  assert.equal(isReviewedGuideContent({ ...valid, reviewedAt: '2026-02-30' }), false);
  assert.equal(isReviewedGuideContent({ ...valid, sources: sources.slice(0, 2) }), false);
  assert.equal(isReviewedGuideContent({ ...valid, sections: [] }), false);
  assert.equal(isReviewedGuideContent({
    ...valid,
    sources: [...sources.slice(0, 2), { title: 'Bad URL', publisher: 'Test', url: 'javascript:alert(1)', accessedAt: '2026-12-19' }]
  }), false);
});

test('reviewed country guides render indexable, sourced content without cross-country links', () => {
  const country = getCountryGuide('nigeria');
  const sources = [
    { title: 'Source one', publisher: 'Official Publisher', url: 'https://example.gov/source-1', accessedAt: '2026-12-19' },
    { title: 'Source two', publisher: 'Official Publisher', url: 'https://example.gov/source-2', accessedAt: '2026-12-19' },
    { title: 'Source three', publisher: 'Official Publisher', url: 'https://example.gov/source-3', accessedAt: '2026-12-19' }
  ];
  const content = {
    title: 'How to Start Dropshipping in Testland: Reviewed Guide',
    seoTitle: 'Testland Dropshipping Guide | Nexatech',
    description: 'A reviewed test guide.',
    quickAnswer: 'Start with a tested offer.',
    publishedAt: '2026-11-14',
    reviewedAt: '2026-12-19',
    reviewer: 'Test Reviewer',
    sections: [{ heading: 'Unique local payments section', paragraphs: ['A local paragraph.'], bullets: ['Local bullet.'] }],
    faq: [{ q: 'Unique FAQ question?', a: 'Unique answer.' }],
    sources
  };
  const html = renderReviewedCountryGuide(country, content, SITE);
  assert.equal(robotsOf(html), 'index,follow,max-image-preview:large');
  assert.equal(canonicalOf(html), `${SITE}/blog/how-to-start-dropshipping-in-nigeria`);
  assert.match(html, /Unique local payments section/);
  assert.match(html, /Reviewed by Test Reviewer/);
  assert.match(html, /"dateModified":"2026-12-19"/);
  assert.match(html, /"@type":"FAQPage"/);
  assert.match(html, /https:\/\/example\.gov\/source-1/);
  assert.equal(guideLinks(html).length, 0);
});

test('sitemap entries include only reviewed country guides', () => {
  const entries = reviewedCountryGuideSitemapEntries();
  assert.equal(entries.length, REVIEWED_COUNTRY_GUIDE_COUNT);
  const slugs = new Set(entries.map(entry => entry.loc.replace('/blog/how-to-start-dropshipping-in-', '')));
  for(const entry of entries){
    assert.match(entry.loc, /^\/blog\/how-to-start-dropshipping-in-[a-z0-9-]+$/);
    assert.match(entry.lastmod, /^\d{4}-\d{2}-\d{2}$/);
  }
  for(const country of COUNTRY_GUIDES){
    if(!isCountryIndexable(country.slug)) assert.equal(slugs.has(country.slug), false);
  }
});

test('reviewed content files pass the loader, renderer, hub and sitemap gate end to end', async () => {
  const temp = mkdtempSync(path.join(tmpdir(), 'nexatech-country-guides-'));
  try {
    cpSync(path.join(PROJECT_ROOT, 'country-guides.js'), path.join(temp, 'country-guides.js'));
    cpSync(path.join(PROJECT_ROOT, 'package.json'), path.join(temp, 'package.json'));
    mkdirSync(path.join(temp, 'data', 'country-guides'), { recursive: true });
    cpSync(path.join(PROJECT_ROOT, 'data', 'countries.json'), path.join(temp, 'data', 'countries.json'));
    const guide = {
      slug: 'zimbabwe',
      status: 'reviewed',
      title: 'How to Start Dropshipping in Zimbabwe: Fixture Guide',
      description: 'Fixture guide used to verify the reviewed-content loader.',
      quickAnswer: 'Fixture quick answer.',
      reviewer: 'Fixture Reviewer',
      publishedAt: '2026-11-14',
      reviewedAt: '2026-12-19',
      sources: [
        { title: 'Fixture source one', publisher: 'Fixture Publisher', url: 'https://example.gov/one', accessedAt: '2026-12-19' },
        { title: 'Fixture source two', publisher: 'Fixture Publisher', url: 'https://example.gov/two', accessedAt: '2026-12-19' },
        { title: 'Fixture source three', publisher: 'Fixture Publisher', url: 'https://example.gov/three', accessedAt: '2026-12-19' }
      ],
      sections: [{ heading: 'Fixture local payments section', paragraphs: ['Fixture local payments paragraph.'] }],
      faq: [{ q: 'Fixture question?', a: 'Fixture answer.' }]
    };
    writeFileSync(path.join(temp, 'data', 'country-guides', 'zimbabwe.json'), JSON.stringify(guide));
    const mod = await import(pathToFileURL(path.join(temp, 'country-guides.js')).href);

    assert.equal(mod.REVIEWED_COUNTRY_GUIDE_COUNT, 1);
    assert.equal(mod.isCountryIndexable('zimbabwe'), true);
    assert.equal(mod.isCountryIndexable('nigeria'), false);

    const html = mod.renderCountryGuide(mod.getCountryGuide('zimbabwe'), SITE);
    assert.equal(robotsOf(html), 'index,follow,max-image-preview:large');
    assert.match(html, /"@type":"BlogPosting"/);
    assert.match(html, /"@type":"FAQPage"/);
    assert.match(html, /Reviewed by Fixture Reviewer/);
    assert.match(html, /Fixture local payments section/);
    assert.equal(guideLinks(html).length, 0);

    const hub = mod.renderCountryHub(SITE, { page: 1 });
    assert.match(hub, /Reviewed Country Guides/);
    assert.match(hub, /class="country-btn-badge">Reviewed/);
    assert.equal(aToZLinks(hub).length, 1);
    assert.throws(() => mod.renderCountryHub(SITE, { page: 2 }), RangeError);

    assert.deepEqual(mod.reviewedCountryGuideSitemapEntries(), [
      { loc: '/blog/how-to-start-dropshipping-in-zimbabwe', lastmod: '2026-12-19' }
    ]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
