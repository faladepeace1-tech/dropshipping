import fs from 'fs';

const data = JSON.parse(fs.readFileSync(new URL('./data/countries.json', import.meta.url), 'utf8'));
export const COUNTRY_GUIDES = Array.isArray(data.countries) ? data.countries : [];
export const COUNTRY_GUIDE_COUNT = COUNTRY_GUIDES.length;
export const COUNTRY_GUIDE_PAGE_SIZE = 24;
const COUNTRY_BY_SLUG = new Map(COUNTRY_GUIDES.map(c => [c.slug, c]));
const GUIDE_CONTENT_DIR = new URL('./data/country-guides/', import.meta.url);
const SORTED_COUNTRIES = COUNTRY_GUIDES.slice().sort((a, b) => a.name.localeCompare(b.name, 'en'));

const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
}[ch]));

function validDate(value){
  const s = String(value || '').trim();
  if(!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const parsed = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === s;
}

function validSource(source){
  if(!source || !String(source.title || '').trim() || !String(source.publisher || '').trim()) return false;
  if(!validDate(source.accessedAt)) return false;
  try {
    const url = new URL(String(source.url || '').trim());
    return /^https?:$/.test(url.protocol);
  } catch {
    return false;
  }
}

function normalizeSection(section){
  const paragraphs = [];
  if(Array.isArray(section.paragraphs)) paragraphs.push(...section.paragraphs);
  if(typeof section.body === 'string') paragraphs.push(section.body);
  const bullets = Array.isArray(section.bullets) ? section.bullets : (Array.isArray(section.list) ? section.list : []);
  return {
    heading: String(section.heading || section.title || '').trim(),
    paragraphs: paragraphs.map(p => String(p || '').trim()).filter(Boolean),
    bullets: bullets.map(b => String(b || '').trim()).filter(Boolean)
  };
}

function validSection(section){
  if(!section || !String(section.heading || section.title || '').trim()) return false;
  const normalized = normalizeSection(section);
  return normalized.paragraphs.length > 0 || normalized.bullets.length > 0;
}

export function isReviewedGuideContent(entry){
  if(!entry || typeof entry !== 'object' || entry.status !== 'reviewed') return false;
  if(!String(entry.title || '').trim() || !String(entry.description || '').trim()) return false;
  if(!String(entry.reviewer || '').trim()) return false;
  if(!validDate(entry.publishedAt) || !validDate(entry.reviewedAt)) return false;
  if(Date.parse(entry.reviewedAt) < Date.parse(entry.publishedAt)) return false;
  const sources = Array.isArray(entry.sources) ? entry.sources.filter(validSource) : [];
  if(sources.length < 3) return false;
  const sections = Array.isArray(entry.sections) ? entry.sections.filter(validSection) : [];
  return sections.length > 0;
}

function loadReviewedGuides(){
  const out = new Map();
  let names = [];
  try {
    names = fs.readdirSync(GUIDE_CONTENT_DIR);
  } catch {
    return out;
  }
  for(const name of names){
    if(!/\.json$/i.test(name)) continue;
    try {
      const entry = JSON.parse(fs.readFileSync(new URL(name, GUIDE_CONTENT_DIR), 'utf8'));
      const slug = String(entry.slug || name.replace(/\.json$/i, '')).toLowerCase();
      if(!COUNTRY_BY_SLUG.has(slug)){
        console.warn(`Country guide ${name} skipped: unknown country slug "${slug}".`);
        continue;
      }
      if(!isReviewedGuideContent(entry)){
        console.warn(`Country guide ${name} skipped: review gate not met.`);
        continue;
      }
      const faq = Array.isArray(entry.faq)
        ? entry.faq.filter(item => item && String(item.q || '').trim() && String(item.a || '').trim()).map(item => ({ q: String(item.q).trim(), a: String(item.a).trim() }))
        : [];
      out.set(slug, {
        ...entry,
        slug,
        title: String(entry.title).trim(),
        seoTitle: String(entry.seoTitle || entry.title).trim(),
        description: String(entry.description).trim(),
        quickAnswer: String(entry.quickAnswer || '').trim(),
        publishedAt: String(entry.publishedAt).trim(),
        reviewedAt: String(entry.reviewedAt).trim(),
        reviewer: String(entry.reviewer).trim(),
        sources: entry.sources.filter(validSource).map(source => ({
          title: String(source.title).trim(),
          publisher: String(source.publisher).trim(),
          url: String(source.url).trim(),
          accessedAt: String(source.accessedAt).trim()
        })),
        sections: entry.sections.filter(validSection).map(normalizeSection),
        faq
      });
    } catch (e) {
      console.error(`Country guide ${name} failed to load:`, e.message);
    }
  }
  return out;
}

const REVIEWED_COUNTRY_CONTENT = loadReviewedGuides();
export const REVIEWED_COUNTRY_GUIDES = COUNTRY_GUIDES.filter(c => REVIEWED_COUNTRY_CONTENT.has(c.slug));
export const REVIEWED_COUNTRY_GUIDE_COUNT = REVIEWED_COUNTRY_GUIDES.length;

export function isCountryIndexable(slug){
  return REVIEWED_COUNTRY_CONTENT.has(String(slug || '').toLowerCase());
}

export function getReviewedCountryGuide(slug){
  return REVIEWED_COUNTRY_CONTENT.get(String(slug || '').toLowerCase()) || null;
}

export function reviewedCountryGuideSitemapEntries(){
  return REVIEWED_COUNTRY_GUIDES.map(country => {
    const content = REVIEWED_COUNTRY_CONTENT.get(country.slug);
    return { loc: '/blog/how-to-start-dropshipping-in-' + country.slug, lastmod: content.reviewedAt };
  });
}

const ARTICLE_COUNTRIES = new Set([
  'Bahamas', 'Central African Republic', 'Dominican Republic', 'Gambia', 'Marshall Islands',
  'Netherlands', 'Philippines', 'Solomon Islands', 'United Arab Emirates', 'United Kingdom', 'United States'
]);

function countryLabel(country, withArticle){
  if(!withArticle || !ARTICLE_COUNTRIES.has(country.name)) return country.name;
  return 'the ' + country.name;
}

function languageLine(country){
  const langs = Array.isArray(country.languages) ? country.languages.filter(Boolean) : [];
  if(!langs.length) return 'Not listed';
  const shown = langs.slice(0, 3);
  const joined = shown.length === 1 ? shown[0] : shown.slice(0, -1).join(', ') + ' and ' + shown[shown.length - 1];
  return langs.length > shown.length ? joined + ' (plus other local languages)' : joined;
}

function currencyLine(country){
  if(!country.currency) return 'Not listed';
  const symbol = country.currencySymbol ? ` (${country.currencySymbol})` : '';
  return `${country.currency} - ${country.currencyName || 'local currency'}${symbol}`;
}

function siteNodes(siteUrl){
  return [
    {
      '@type': 'Organization',
      '@id': `${siteUrl}/#organization`,
      name: 'Nexatech Dropshipping',
      alternateName: 'Nexatech Dropshipping Store',
      url: `${siteUrl}/`,
      logo: `${siteUrl}/og-image.png`
    },
    {
      '@type': 'WebSite',
      '@id': `${siteUrl}/#website`,
      url: `${siteUrl}/`,
      name: 'Nexatech Dropshipping',
      publisher: { '@id': `${siteUrl}/#organization` }
    }
  ];
}

function countryPageShell({ title, description, canonical, jsonLd, body, siteUrl, ogType = 'article', robots = 'index,follow,max-image-preview:large' }){
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonical)}">
<meta name="robots" content="${esc(robots)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="${esc(ogType)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${esc(siteUrl)}/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(siteUrl)}/og-image.png">
<link rel="icon" type="image/png" href="/favicon.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="alternate" type="application/rss+xml" title="Nexatech Dropshipping Blog" href="/rss.xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&family=Space+Grotesk:wght@500;600;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/css/pages.css">
<link rel="stylesheet" href="/css/redesign.css">
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
</head>
<body class="nx-page">
<header class="nx-head"><div class="container nx-head-inner"><a class="nx-logo" href="/">NEXATECH</a><nav class="nx-nav"><a href="/">Home</a><a href="/pricing">Pricing</a><a href="/themes">Themes</a><a href="/faq">FAQ</a><a href="/blog" aria-current="page">Blog</a><a class="nx-cta" href="/messages">Start a Chat</a></nav></div></header>
<main class="nx-main">
${body}
</main>
<footer class="nx-foot"><div class="container nx-foot-inner"><span>&copy; <span id="year"></span> Nexatech Dropshipping Store. Serving clients worldwide.</span><span><a href="/privacy.html">Privacy</a> &middot; <a href="/terms.html">Terms</a> &middot; <a href="/blog/countries">Country guides</a> &middot; <a href="/rss.xml">RSS</a></span></div></footer>
<script>document.getElementById('year').textContent=new Date().getFullYear();</script>
</body>
</html>`;
}

function countryFactTable(country){
  const region = [country.subregion, country.region].filter(Boolean).join(', ');
  return `<table class="nx-table">
        <tr><th>Region</th><td>${esc(region || 'Not listed')}</td></tr>
        <tr><th>Capital</th><td>${esc(country.capital || 'Not listed')}</td></tr>
        <tr><th>Currency</th><td>${esc(currencyLine(country))}</td></tr>
        <tr><th>Main language(s)</th><td>${esc(languageLine(country))}</td></tr>
      </table>`;
}

function countryBreadcrumb(countryName, pageNumber){
  const base = `<nav class="nx-breadcrumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/blog">Blog</a> / <a href="/blog/countries">Country guides</a>`;
  if(pageNumber && pageNumber > 1) return `${base} / Page ${pageNumber}</nav>`;
  if(countryName) return `${base} / ${esc(countryName)}</nav>`;
  return `${base}</nav>`;
}

function renderFaq(faq){
  if(!faq.length) return '';
  return `<h2 class="nx-h2">Frequently asked questions</h2>
      <div class="nx-faq">
        ${faq.map(item => `<details><summary>${esc(item.q)}</summary><div class="nx-answer">${esc(item.a)}</div></details>`).join('\n        ')}
      </div>`;
}

function renderSources(sources){
  return `<h2 class="nx-h2">Sources and further reading</h2>
      <ul class="nx-list nx-sources">
        ${sources.map(source => `<li><a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.title)}</a> &mdash; ${esc(source.publisher)} <span class="nx-muted">(accessed ${esc(source.accessedAt)})</span></li>`).join('\n        ')}
      </ul>`;
}

function renderSections(sections){
  return sections.map(section => `<h2 class="nx-h2">${esc(section.heading)}</h2>
      ${section.paragraphs.map(p => `<p>${esc(p)}</p>`).join('\n      ')}
      ${section.bullets.length ? `<ul class="nx-list">
        ${section.bullets.map(bullet => `<li>${esc(bullet)}</li>`).join('\n        ')}
      </ul>` : ''}`).join('\n      ');
}

export function renderReviewedCountryGuide(country, content, siteUrl){
  const label = countryLabel(country, true);
  const canonical = `${siteUrl}/blog/how-to-start-dropshipping-in-${country.slug}`;
  const title = content.seoTitle || `${content.title} | Nexatech`;
  const description = content.description;
  const faq = content.faq || [];
  const graph = [
    {
      '@type': 'BlogPosting',
      '@id': canonical + '#article',
      headline: content.title,
      description,
      datePublished: content.publishedAt,
      dateModified: content.reviewedAt,
      author: { '@type': 'Organization', name: 'Nexatech' },
      publisher: { '@id': `${siteUrl}/#organization` },
      mainEntityOfPage: canonical,
      image: `${siteUrl}/og-image.png`,
      about: { '@type': 'Country', name: country.name },
      spatialCoverage: { '@type': 'Country', name: country.name },
      inLanguage: 'en',
      citation: content.sources.map(source => source.url)
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${siteUrl}/` },
        { '@type': 'ListItem', position: 2, name: 'Blog', item: `${siteUrl}/blog` },
        { '@type': 'ListItem', position: 3, name: 'Country guides', item: `${siteUrl}/blog/countries` },
        { '@type': 'ListItem', position: 4, name: country.name, item: canonical }
      ]
    }
  ];
  if(faq.length){
    graph.push({
      '@type': 'FAQPage',
      mainEntity: faq.map(item => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: { '@type': 'Answer', text: item.a }
      }))
    });
  }
  graph.push(...siteNodes(siteUrl));
  const jsonLd = { '@context': 'https://schema.org', '@graph': graph };
  const body = `<div class="container">
    ${countryBreadcrumb(country.name)}
    <article class="nx-post">
      <p class="nx-kicker">Dropshipping in ${esc(label)}</p>
      <h1 class="nx-h1">${esc(content.title)}</h1>
      <p class="nx-lead">${esc(content.description)}</p>
      <p class="nx-muted" style="font-size:13px">Reviewed by ${esc(content.reviewer)} &middot; Last updated <time datetime="${esc(content.reviewedAt)}">${esc(content.reviewedAt)}</time></p>
      ${content.quickAnswer ? `<div class="nx-card" style="margin-top:22px"><strong>Quick answer:</strong> ${esc(content.quickAnswer)}</div>` : ''}

      <h2 class="nx-h2">${esc(country.name)} market snapshot</h2>
      ${countryFactTable(country)}

      ${renderSections(content.sections)}

      ${renderFaq(faq)}

      ${renderSources(content.sources)}

      <h2 class="nx-h2">Next step</h2>
      <p>If you want a store built around a specific country instead of a generic template, compare the <a href="/pricing">packages</a>, browse <a href="/themes">ready-made themes</a>, or <a href="/messages">start a private chat</a>. You can also return to the <a href="/blog/countries">country guide index</a> or read the <a href="/faq">setup FAQ</a>.</p>
      <p><a class="nx-btn" href="/pricing">View Pricing &amp; Order</a> <a class="nx-btn-ghost" href="/messages">Start a Chat</a></p>
      <p class="nx-muted" style="font-size:12px">This guide is educational. Payment, tax, import and consumer rules change. Verify the current requirements for ${esc(label)} with local professionals before you launch or scale.</p>
    </article>
  </div>`;
  return countryPageShell({ title, description, canonical, jsonLd, body, siteUrl });
}

export function renderCountryOverview(country, siteUrl){
  const label = countryLabel(country, true);
  const canonical = `${siteUrl}/blog/how-to-start-dropshipping-in-${country.slug}`;
  const title = `Dropshipping in ${label}: Country Overview | Nexatech`;
  const description = `Country overview for ${label}: region, capital, currency and languages, plus the status of the full Nexatech dropshipping guide.`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': canonical + '#webpage',
        url: canonical,
        name: title,
        description,
        isPartOf: { '@id': `${siteUrl}/#website` },
        about: { '@type': 'Country', name: country.name },
        inLanguage: 'en'
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${siteUrl}/` },
          { '@type': 'ListItem', position: 2, name: 'Blog', item: `${siteUrl}/blog` },
          { '@type': 'ListItem', position: 3, name: 'Country guides', item: `${siteUrl}/blog/countries` },
          { '@type': 'ListItem', position: 4, name: country.name, item: canonical }
        ]
      },
      ...siteNodes(siteUrl)
    ]
  };
  const body = `<div class="container">
    ${countryBreadcrumb(country.name)}
    <article class="nx-post">
      <p class="nx-kicker">Dropshipping in ${esc(label)}</p>
      <h1 class="nx-h1">Dropshipping in ${esc(label)}: Country Overview</h1>
      <p class="nx-lead">A factual overview for ${esc(label)}. The full, source-cited dropshipping guide for this market is being researched and reviewed before publication.</p>

      <h2 class="nx-h2">${esc(country.name)} market snapshot</h2>
      ${countryFactTable(country)}

      <div class="nx-card" style="margin-top:22px"><strong>Full guide under review:</strong> This page currently provides country facts only. A detailed Nexatech guide covering payments, tax, delivery, suppliers, product angles and local rules will be published here only after it has been researched, sourced and reviewed.</div>

      <h2 class="nx-h2">Browse and plan</h2>
      <p>Use the country guide index to see which markets have a reviewed in-depth guide, compare the <a href="/pricing">store packages</a>, or <a href="/messages">ask a question</a>.</p>
      <p><a class="nx-btn-ghost" href="/blog/countries">All country guides</a> <a class="nx-btn-ghost" href="/pricing">View Pricing</a> <a class="nx-btn-ghost" href="/faq">Setup FAQ</a></p>
    </article>
  </div>`;
  return countryPageShell({ title, description, canonical, jsonLd, body, siteUrl, ogType: 'website', robots: 'noindex,follow' });
}

export function getCountryGuide(slug){
  return COUNTRY_BY_SLUG.get(String(slug || '').toLowerCase()) || null;
}

export function renderCountryGuide(country, siteUrl){
  const content = REVIEWED_COUNTRY_CONTENT.get(String(country.slug || '').toLowerCase());
  return content ? renderReviewedCountryGuide(country, content, siteUrl) : renderCountryOverview(country, siteUrl);
}

export function countryGuidePageCount(){
  return Math.max(1, Math.ceil(COUNTRY_GUIDE_COUNT / COUNTRY_GUIDE_PAGE_SIZE));
}

function countryPagePath(page){
  return page <= 1 ? '/blog/countries' : `/blog/countries/page/${page}`;
}

function countryButton(country, reviewed){
  const meta = [country.currency, country.region].filter(Boolean).map(value => esc(value)).join(' &middot; ');
  return `<li><a class="country-btn" href="/blog/how-to-start-dropshipping-in-${esc(country.slug)}"><span class="country-btn-name">${esc(country.name)}</span><span class="country-btn-meta">${meta || 'Country guide'}</span>${reviewed ? '<span class="country-btn-badge">Reviewed</span>' : ''}</a></li>`;
}

function renderCountryPagination(page, totalPages){
  if(totalPages <= 1) return '';
  const items = [];
  if(page > 1) items.push(`<a class="country-page-link" rel="prev" href="${countryPagePath(page - 1)}" aria-label="Previous page">Previous</a>`);
  else items.push('<span class="country-page-link is-disabled" aria-disabled="true">Previous</span>');
  for(let p = 1; p <= totalPages; p++){
    if(p === page) items.push(`<span class="country-page-link is-current" aria-current="page">${p}</span>`);
    else items.push(`<a class="country-page-link" href="${countryPagePath(p)}" aria-label="Page ${p}">${p}</a>`);
  }
  if(page < totalPages) items.push(`<a class="country-page-link" rel="next" href="${countryPagePath(page + 1)}" aria-label="Next page">Next</a>`);
  else items.push('<span class="country-page-link is-disabled" aria-disabled="true">Next</span>');
  return `<nav class="country-pagination" aria-label="Country guide pages">${items.join('\n        ')}</nav>`;
}

export function renderCountryHub(siteUrl, { page = 1 } = {}){
  const totalPages = countryGuidePageCount();
  if(!Number.isInteger(page) || page < 1 || page > totalPages) throw new RangeError('Invalid country guide page');
  const start = (page - 1) * COUNTRY_GUIDE_PAGE_SIZE;
  const countries = SORTED_COUNTRIES.slice(start, start + COUNTRY_GUIDE_PAGE_SIZE);
  const canonical = page === 1 ? `${siteUrl}/blog/countries` : `${siteUrl}/blog/countries/page/${page}`;
  const title = page === 1
    ? `Dropshipping Country Guides: ${COUNTRY_GUIDE_COUNT} Countries | Nexatech`
    : `Dropshipping Country Guides - Page ${page} of ${totalPages} | Nexatech`;
  const description = page === 1
    ? `Browse dropshipping country guides for ${COUNTRY_GUIDE_COUNT} countries. Reviewed in-depth guides and factual country overviews covering currency, payments, delivery and local rules.`
    : `Browse page ${page} of ${totalPages} of Nexatech country guides, with country buttons for local currency, region and market overviews.`;
  const graph = [];
  if(page === 1){
    graph.push({
      '@type': 'CollectionPage',
      '@id': canonical + '#webpage',
      url: canonical,
      name: title,
      description,
      isPartOf: { '@id': `${siteUrl}/#website` },
      mainEntity: { '@id': canonical + '#list' },
      inLanguage: 'en'
    });
    graph.push({
      '@type': 'ItemList',
      '@id': canonical + '#list',
      name: title,
      numberOfItems: countries.length,
      itemListElement: countries.map((c, index) => ({
        '@type': 'ListItem',
        position: start + index + 1,
        url: `${siteUrl}/blog/how-to-start-dropshipping-in-${c.slug}`,
        name: c.name
      }))
    });
  } else {
    graph.push({
      '@type': 'WebPage',
      '@id': canonical + '#webpage',
      url: canonical,
      name: title,
      description,
      isPartOf: { '@id': `${siteUrl}/#website` },
      inLanguage: 'en'
    });
  }
  graph.push({
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${siteUrl}/` },
      { '@type': 'ListItem', position: 2, name: 'Blog', item: `${siteUrl}/blog` },
      { '@type': 'ListItem', position: 3, name: 'Country guides', item: `${siteUrl}/blog/countries` },
      ...(page > 1 ? [{ '@type': 'ListItem', position: 4, name: `Page ${page}`, item: canonical }] : [])
    ]
  });
  graph.push(...siteNodes(siteUrl));
  const jsonLd = { '@context': 'https://schema.org', '@graph': graph };
  const featured = page === 1 && REVIEWED_COUNTRY_GUIDES.length
    ? `<h2 class="nx-h2">Reviewed in-depth guides</h2>
      <ul class="country-index country-index-featured" role="list">
        ${REVIEWED_COUNTRY_GUIDES.slice().sort((a, b) => a.name.localeCompare(b.name, 'en')).slice(0, 12).map(c => countryButton(c, true)).join('\n        ')}
      </ul>`
    : '';
  const body = `<div class="container">
    ${countryBreadcrumb('', page)}
    <div class="nx-post">
      <p class="nx-kicker">Dropshipping by Country</p>
      <h1 class="nx-h1">${page === 1 ? 'Dropshipping Country Guides' : `Dropshipping Country Guides - Page ${page}`}</h1>
      <p class="nx-lead">${page === 1 ? `Choose a country for a market overview or a reviewed in-depth guide. ${COUNTRY_GUIDE_COUNT} countries, one practical directory.` : `Countries ${start + 1}-${Math.min(start + COUNTRY_GUIDE_PAGE_SIZE, COUNTRY_GUIDE_COUNT)} of ${COUNTRY_GUIDE_COUNT}. Use the page buttons below to browse every market.`}</p>
      <div class="nx-card" style="margin-top:22px"><strong>Start here:</strong> pick your target market. Guides marked as reviewed are source-cited and checked before publication; other country pages currently provide a factual overview while the full guide is under review.</div>
      ${featured}
      <h2 class="nx-h2">All countries A-Z</h2>
      <ul class="country-index" role="list">
        ${countries.map(c => countryButton(c, isCountryIndexable(c.slug))).join('\n        ')}
      </ul>
      ${renderCountryPagination(page, totalPages)}
      <h2 class="nx-h2">Build for your target market</h2>
      <p>If you want a store built for a specific country, compare the <a href="/pricing">done-for-you packages</a> or browse <a href="/themes">ready-made themes</a>. You can also read the <a href="/blog">general dropshipping blog</a> and the <a href="/faq">setup FAQ</a>.</p>
      <p><a class="nx-btn" href="/pricing">View Pricing &amp; Order</a> <a class="nx-btn-ghost" href="/messages">Start a Chat</a></p>
    </div>
  </div>`;
  return countryPageShell({
    title,
    description,
    canonical,
    jsonLd,
    body,
    siteUrl,
    ogType: 'website',
    robots: page === 1 ? 'index,follow,max-image-preview:large' : 'noindex,follow'
  });
}
