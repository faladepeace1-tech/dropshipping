const SITE_FALLBACK = 'https://nexatechds.com';

const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
}[ch]));

const jsonLd = (value) => `<script type="application/ld+json">${JSON.stringify(value, null, 2).replace(/</g, '\\u003c')}</script>`;

const service = (data) => data;

export const SERVICE_PAGES = [
  service({
    slug: 'done-for-you-dropshipping-store',
    name: 'Done-For-You Dropshipping Store',
    kicker: 'Done-for-you store build',
    h1: 'Done-For-You Dropshipping Store Setup',
    metaTitle: 'Done-For-You Dropshipping Store Build | Nexatech',
    description: 'Get a complete dropshipping store built for you: niche and product research, design, supplier setup, payments and handover in 7 to 14 days.',
    lead: 'A done-for-you dropshipping store is researched, designed, built, connected and tested for you. You receive a store that is ready to sell, built in your account, with full ownership from day one.',
    quickAnswer: 'Nexatech builds the store for you: we validate the niche, research products, design the storefront, write conversion-focused copy, connect suppliers and payments, test the checkout and hand over full ownership. Most builds take 7 to 14 days.',
    priceNote: 'Store build packages start at {{starterPrice}}. Domain, platform subscription, paid apps and ad spend are separate.',
    turnaround: '7 to 14 days after kickoff',
    bestFor: 'First-time founders and busy owners who want a working store without building it themselves.',
    deliverables: [
      'Niche validation and product research before the build starts',
      'Premium store design with mobile-first home, collection and product pages',
      'Conversion-focused copy for the home page, product pages and trust sections',
      'Supplier connection through DSers or AutoDS, with shipping profiles configured',
      'Payment gateway integration and a tested checkout flow',
      'Basic on-page SEO, a handover walkthrough and a launch roadmap'
    ],
    includes: [
      'A store built inside your own Shopify account',
      'Product listings with titles, descriptions, images and variants',
      'Brand colors, typography, logo placement and trust blocks',
      'Shipping zones, rates and basic tax settings for your target market',
      'Order-flow testing before handover so you know what to expect',
      'A recorded or live walkthrough showing how to process orders and edit the store'
    ],
    process: [
      { title: 'Kickoff and direction', text: 'We confirm your niche, target country, brand direction, package and the account we will build in.' },
      { title: 'Research and build', text: 'We validate the product range, design the storefront, write copy and assemble the core pages.' },
      { title: 'Connect and test', text: 'Suppliers, shipping, payments, apps and checkout are connected and tested on mobile and desktop.' },
      { title: 'Handover', text: 'You get full ownership, a walkthrough, a launch checklist and a support window based on your package.' }
    ],
    faq: [
      { q: 'What is a done-for-you dropshipping store?', a: 'It is a complete store built by our team in your account. You receive a researched product range, designed storefront, supplier connections, payment setup, tested checkout and handover instead of an empty template.' },
      { q: 'How long does a done-for-you store take?', a: 'Most builds take 7 to 14 days after kickoff, depending on the package and how quickly you provide brand details and approvals.' },
      { q: 'Do I own the store and domain?', a: 'Yes. The store is built in your account and the domain is registered in your name. You keep ownership of the store, content and customer data.' },
      { q: 'How much does a done-for-you dropshipping store cost?', a: 'Packages start at {{starterPrice}}. The current range is {{priceList}}. Domain, platform subscription, paid apps and ad spend are separate from the build price.' },
      { q: 'Do you guarantee sales?', a: 'No. We build the store and give you a launch plan, but results depend on your offer, traffic and follow-through. We do not promise revenue or income.' },
      { q: 'Can I choose my own niche and products?', a: 'Yes. If you already have a niche or product direction, we build around it. If you do not, we research options based on demand, competition and supplier availability before recommending a direction.' }
    ],
    related: ['dropshipping-store-setup-service', 'hire-dropshipping-store-builder', 'shopify-dropshipping-store-setup'],
    blogSlugs: ['done-for-you-dropshipping-store-worth-it', 'dropshipping-store-setup-cost']
  }),
  service({
    slug: 'dropshipping-store-setup-service',
    name: 'Dropshipping Store Setup Service',
    kicker: 'Full store setup service',
    h1: 'Dropshipping Store Setup Service',
    metaTitle: 'Dropshipping Store Setup Service | Nexatech Dropshipping',
    description: 'A complete dropshipping store setup service: products, suppliers, payments, shipping, design and testing handled before handover.',
    lead: 'A store setup service covers the work between a good idea and a store that can take orders. Nexatech handles the research, build, integrations and testing, then shows you how to run it.',
    quickAnswer: 'A dropshipping store setup service includes niche and product research, store design, copywriting, supplier connections, payment and shipping setup, checkout testing, basic SEO and handover. Nexatech delivers this in 7 to 14 days with packages starting at {{starterPrice}}.',
    priceNote: 'Setup packages start at {{starterPrice}}. The right package depends on product count, branding needs and support length.',
    turnaround: '7 to 14 days after kickoff',
    bestFor: 'Founders who want the technical setup handled end to end, not just a theme installed.',
    deliverables: [
      'Niche and product research with margin and supplier checks',
      'Store build with product pages, collections, navigation and trust content',
      'Supplier app connection and fulfillment settings',
      'Payment gateway, shipping zones and basic tax configuration',
      'Checkout and order-flow testing before launch',
      'Handover walkthrough, basic SEO and a launch checklist'
    ],
    includes: [
      'A documented scope so you know what is being built',
      'A store built in your account, not on a rented agency domain',
      'Product copy written for buyers instead of copied from suppliers',
      'Mobile and desktop checks on the important pages',
      'A backup plan for supplier stock issues where available',
      'A support window that starts after handover'
    ],
    process: [
      { title: 'Scope and access', text: 'We confirm the package, niche, target country and the store account we will work in.' },
      { title: 'Research and store build', text: 'We select the product range, build the pages and write the copy that explains the offer.' },
      { title: 'Integrations', text: 'Suppliers, shipping, payments, apps and tracking are connected and configured.' },
      { title: 'Test and hand over', text: 'We run a test order, fix blockers, walk you through the admin and hand over ownership.' }
    ],
    faq: [
      { q: 'What does a dropshipping store setup service include?', a: 'It includes niche and product research, store design, copy, product listings, supplier setup, payments, shipping, checkout testing, basic SEO and handover. Exact deliverables depend on the package you choose.' },
      { q: 'Can you set up payments and shipping?', a: 'Yes. We connect the payment gateway available for your country and configure shipping zones and rates for your target market. Gateway approval is controlled by the provider, not by us.' },
      { q: 'Do you connect suppliers?', a: 'Yes. We source and connect suppliers through tools such as DSers or AutoDS, configure shipping profiles and test the order flow before handover.' },
      { q: 'What do you need from me to start?', a: 'Your niche or product direction, brand name ideas, target country, contact details and access to the store account you want us to build in.' },
      { q: 'Can I set up the store myself and hire you for one part?', a: 'Yes. Setup is available as a full build, while a revamp, redesign, migration or maintenance scope can be quoted separately. Tell us what is already done and what is blocking you.' },
      { q: 'Is ongoing management included?', a: 'No. The setup service ends at handover plus the support window included in your package. Ongoing order processing or store management can be quoted as a separate service.' }
    ],
    related: ['done-for-you-dropshipping-store', 'shopify-dropshipping-store-setup', 'dropshipping-store-maintenance'],
    blogSlugs: ['dropshipping-store-setup-cost', 'how-to-start-dropshipping-with-500-dollars']
  }),
  service({
    slug: 'hire-dropshipping-store-builder',
    name: 'Hire a Dropshipping Store Builder',
    kicker: 'Hiring guide and service',
    h1: 'Hire a Dropshipping Store Builder',
    metaTitle: 'Hire a Dropshipping Store Builder | Nexatech Dropshipping',
    description: 'What to ask before you hire a dropshipping store builder, what fair scope looks like, and how Nexatech handles ownership, timelines and handover.',
    lead: 'Hiring a store builder is a trust decision as much as a budget decision. The right builder shows you the scope, works in your account and explains exactly what you own at the end.',
    quickAnswer: 'Before you hire a dropshipping store builder, confirm the deliverables, who owns the store and domain, what access you keep, the revision policy, the support window and whether sales are guaranteed. Nexatech builds in your account, hands over 100% ownership and does not guarantee sales.',
    priceNote: 'Nexatech builds start at {{starterPrice}}. Custom revamp, migration and maintenance scopes are quoted after a short review.',
    turnaround: '7 to 14 days for a standard build',
    bestFor: 'Buyers comparing agencies, freelancers and done-for-you providers before paying a deposit.',
    deliverables: [
      'A written scope that lists what is included and what is not',
      'Access to the store account in your name, not an agency-owned account',
      'Clear ownership of the domain, content, products and customer data',
      'A realistic timeline and a named point of contact',
      'A revision and support policy explained before payment',
      'A handover walkthrough so you are not dependent on the builder'
    ],
    includes: [
      'A written list of deliverables by package',
      'A build inside your Shopify account where possible',
      'Supplier and payment setup with a tested checkout',
      'Basic SEO and a launch checklist',
      'A support window after handover',
      'An honest statement that sales depend on traffic, offer and execution'
    ],
    process: [
      { title: 'Compare the scope', text: 'Ask every builder for the same deliverable list, timeline and ownership terms.' },
      { title: 'Check access and ownership', text: 'Confirm the store, domain and customer data stay in your name and you keep admin access.' },
      { title: 'Agree on handover', text: 'Put revisions, support, handover criteria and final payment terms in writing.' },
      { title: 'Start with clear expectations', text: 'A good builder explains what they will do, what they will not do and how success is measured.' }
    ],
    faq: [
      { q: 'How do I hire a dropshipping store builder safely?', a: 'Ask for a written scope, confirm who owns the store and domain, check how revisions and support work, and never hand over full payment without a clear handover definition. Keep admin access in your own account.' },
      { q: 'What should I ask before paying a deposit?', a: 'Ask what is included by package, how many products and revisions you get, how long the build takes, what support is included, what happens if you are unhappy and whether the builder guarantees sales.' },
      { q: 'How much does it cost to hire a dropshipping store builder?', a: 'Prices vary by scope. Nexatech packages start at {{starterPrice}}, with the current range at {{priceList}}. Custom work such as a migration or ongoing maintenance is quoted separately.' },
      { q: 'How do I avoid dropshipping store builder scams?', a: 'Be cautious of guaranteed income claims, pressure to pay outside a traceable checkout, refusal to build in your account and vague deliverables. Ask for a walkthrough of past work and keep a written agreement.' },
      { q: 'Can I hire a builder for just a redesign or migration?', a: 'Yes. You do not always need a full build. A redesign, revamp, migration or maintenance project can be scoped on its own if the rest of your store is already working.' },
      { q: 'Do you guarantee my store will make money?', a: 'No. We build the store and give you a launch plan, but revenue depends on your product, offer, traffic and follow-through. Anyone who guarantees sales is not being honest.' }
    ],
    related: ['done-for-you-dropshipping-store', 'dropshipping-store-revamp', 'dropshipping-store-migration'],
    blogSlugs: ['done-for-you-dropshipping-store-worth-it', 'dropshipping-mistakes-beginners']
  }),
  service({
    slug: 'shopify-dropshipping-store-setup',
    name: 'Shopify Dropshipping Store Setup',
    kicker: 'Shopify setup service',
    h1: 'Shopify Dropshipping Store Setup',
    metaTitle: 'Shopify Dropshipping Store Setup | Nexatech Dropshipping',
    description: 'Shopify dropshipping store setup with products, theme, supplier apps, payments, shipping, testing and handover in 7 to 14 days.',
    lead: 'Shopify is the platform behind most Nexatech builds because it supports reliable payments, supplier apps and a mobile-first storefront. We set it up around your niche and hand over the keys.',
    quickAnswer: 'Shopify dropshipping store setup includes a premium theme, product listings, collections, navigation, supplier apps such as DSers or AutoDS, payment and shipping settings, checkout testing, basic SEO and a handover walkthrough. Nexatech builds in your Shopify account so you own it.',
    priceNote: 'Shopify build packages start at {{starterPrice}}. Your Shopify subscription, domain, paid apps and ad spend are separate.',
    turnaround: '7 to 14 days after kickoff',
    bestFor: 'New store owners who want a Shopify store built correctly, or existing Shopify owners who need a clean rebuild.',
    deliverables: [
      'Shopify store configured in your own account',
      'Premium theme selected and customized for your niche',
      'Product listings, collections, variants, images and copy',
      'DSers or AutoDS supplier connection and shipping profiles',
      'Payments, checkout, basic taxes and order-flow testing',
      'Basic on-page SEO, domain connection and handover walkthrough'
    ],
    includes: [
      'Store settings, navigation and key pages',
      'Product pages built around buyer questions and objections',
      'Trust sections, shipping clarity and returns information',
      'Pixel and analytics placement where access is provided',
      'A mobile and desktop check before launch',
      'A walkthrough of products, orders and daily store tasks'
    ],
    process: [
      { title: 'Account and niche', text: 'We confirm your Shopify account, target market, niche and brand direction.' },
      { title: 'Theme and content', text: 'We customize the theme, build collections and write product and homepage copy.' },
      { title: 'Apps and checkout', text: 'Suppliers, payments, shipping, taxes and tracking are connected and tested.' },
      { title: 'Launch and handover', text: 'We remove launch blockers, walk you through the admin and hand over full ownership.' }
    ],
    faq: [
      { q: 'Do I need to have Shopify before I start?', a: 'You can start a Shopify trial or paid account before kickoff. We build in your account so you keep ownership and can manage the store after handover.' },
      { q: 'Can you use my existing Shopify account?', a: 'Yes. We can build in an existing Shopify store. If you already have products, a redesign or revamp scope may fit better than a full new build.' },
      { q: 'Do you set up Shopify Payments?', a: 'We connect the payment provider available for your country and test the checkout. Approval is controlled by Shopify and the payment provider, so we cannot guarantee acceptance.' },
      { q: 'Which supplier app do you use?', a: 'Most builds use DSers or AutoDS. The right choice depends on your suppliers, product count and how you want to process orders after handover.' },
      { q: 'Can you migrate my existing store to Shopify?', a: 'Yes. See our dropshipping store migration service for moving products, collections, customers, orders, SEO redirects and domain settings from another platform.' },
      { q: 'How long does Shopify store setup take?', a: 'Most builds take 7 to 14 days after kickoff. The timeline depends on the package and how quickly you provide brand details and approve the design.' }
    ],
    related: ['done-for-you-dropshipping-store', 'dropshipping-store-migration', 'dropshipping-store-redesign'],
    blogSlugs: ['shopify-vs-woocommerce-dropshipping', 'best-shopify-apps-for-dropshipping']
  }),
  service({
    slug: 'dropshipping-store-revamp',
    name: 'Dropshipping Store Revamp',
    kicker: 'Conversion-focused revamp',
    h1: 'Dropshipping Store Revamp',
    metaTitle: 'Dropshipping Store Revamp | Nexatech Dropshipping',
    description: 'Revamp an existing dropshipping store that is not converting: audit, offer clarity, product pages, trust, mobile UX, speed and checkout fixes.',
    lead: 'A store revamp is for an existing shop that gets visitors but not enough orders. We audit the buying journey, fix the weak parts and rebuild the pages that stand between traffic and checkout.',
    quickAnswer: 'A dropshipping store revamp starts with an audit of your offer, product pages, trust signals, mobile experience, speed and checkout. We then rebuild the highest-impact pages and leave you with a clearer store and a prioritized action list. Custom scope is quoted after review.',
    priceNote: 'Revamp projects are quoted after a short audit. Full new builds start at {{starterPrice}}.',
    turnaround: 'Typically 7 to 14 days depending on scope',
    bestFor: 'Store owners with traffic and weak conversion, an outdated theme or unclear product pages.',
    deliverables: [
      'Conversion audit of home, collection, product, cart and checkout flow',
      'Offer and messaging review so the value is clear above the fold',
      'Product page rebuild with stronger copy, images and objection handling',
      'Trust, shipping, returns and FAQ improvements',
      'Mobile UX and speed cleanup on the highest-traffic templates',
      'Prioritized list of remaining fixes and tests after handover'
    ],
    includes: [
      'Review of real pages, not a generic checklist',
      'A prioritized plan based on revenue impact and effort',
      'Implementation of the agreed high-impact changes',
      'Before-and-after checks on key pages',
      'A short handover call or document explaining what changed',
      'No invented reviews, claims or sales numbers'
    ],
    process: [
      { title: 'Audit', text: 'We review your store, traffic sources, product pages and checkout to find the biggest leaks.' },
      { title: 'Prioritize', text: 'We agree on the pages and changes that are most likely to improve conversion within scope.' },
      { title: 'Rebuild', text: 'We rewrite, redesign and reconnect the agreed pages, apps and settings.' },
      { title: 'Test and hand over', text: 'We check mobile and desktop, document the changes and leave you a next-test list.' }
    ],
    faq: [
      { q: 'What is a dropshipping store revamp?', a: 'A revamp improves an existing store instead of building a new one from scratch. It usually focuses on conversion: offer clarity, product pages, trust, mobile UX, speed and checkout friction.' },
      { q: 'How do I know if my store needs a revamp?', a: 'Common signs include steady traffic with low add-to-cart rates, high checkout abandonment, unclear product pages, slow mobile pages or a store that looks less trustworthy than competitors.' },
      { q: 'Do I keep my existing products and brand?', a: 'Yes, unless you want to change them. A revamp can keep your products, brand and customer data while improving the pages and buying journey around them.' },
      { q: 'Can you revamp a store on any platform?', a: 'Most revamps are on Shopify. We can review WooCommerce and other platforms, but the implementation scope depends on the platform and access.' },
      { q: 'How much does a store revamp cost?', a: 'Revamp pricing depends on the audit findings and the number of templates involved. We quote after reviewing the store. A full new build starts at {{starterPrice}}.' },
      { q: 'Do you guarantee more sales after a revamp?', a: 'No. We improve the store experience and remove clear friction, but sales also depend on traffic quality, offer, pricing and follow-through. We do not guarantee revenue.' }
    ],
    related: ['dropshipping-store-redesign', 'dropshipping-store-maintenance', 'dropshipping-store-migration'],
    blogSlugs: ['dropshipping-store-conversion-rate', 'dropshipping-store-seo']
  }),
  service({
    slug: 'dropshipping-store-redesign',
    name: 'Dropshipping Store Redesign',
    kicker: 'Brand and UX redesign',
    h1: 'Dropshipping Store Redesign',
    metaTitle: 'Dropshipping Store Redesign | Nexatech Dropshipping',
    description: 'Redesign your dropshipping store with a stronger brand, cleaner mobile UX, better product pages and a theme built around your niche.',
    lead: 'A redesign changes how your store looks and feels. If your site looks like a generic template or your brand no longer matches your products, a focused redesign can make the buying experience clearer and more credible.',
    quickAnswer: 'A dropshipping store redesign covers visual direction, theme customization, typography, layout, mobile UX, product page design and brand consistency. It can be paired with a conversion revamp if the offer and copy also need work. Custom scope is quoted after review.',
    priceNote: 'Redesign projects are quoted after a short review. Full new builds start at {{starterPrice}}.',
    turnaround: 'Typically 7 to 14 days depending on scope',
    bestFor: 'Stores with a dated theme, weak brand presentation or a generic template that does not match the niche.',
    deliverables: [
      'Visual direction and brand consistency review',
      'Theme selection or customization for your niche',
      'Home page, collection and product page layout redesign',
      'Typography, color, spacing and mobile responsiveness improvements',
      'Reusable sections and content blocks for future campaigns',
      'Handover notes so you can edit the new design yourself'
    ],
    includes: [
      'A design direction based on your products and audience',
      'Clean, mobile-first page layouts',
      'Product page hierarchy that makes price, benefits and shipping clear',
      'Consistent header, footer and trust sections',
      'Basic accessibility and performance checks',
      'A walkthrough of the sections you will edit most'
    ],
    process: [
      { title: 'Review', text: 'We look at your current store, brand assets, competitors and the pages customers use most.' },
      { title: 'Direction', text: 'We agree on the visual direction, priority pages and what will stay the same.' },
      { title: 'Design and build', text: 'We customize the theme, rebuild layouts and apply the design across key templates.' },
      { title: 'Check and hand over', text: 'We test mobile and desktop, fix layout issues and show you how to edit the new sections.' }
    ],
    faq: [
      { q: 'What is the difference between a redesign and a revamp?', a: 'A redesign focuses on look, feel, layout and brand consistency. A revamp is broader and starts with conversion analysis, then fixes offer clarity, copy, trust, speed and checkout friction as well as design.' },
      { q: 'Will a redesign hurt my SEO?', a: 'A careful redesign should preserve URLs, titles, descriptions, headings and internal links. If anything must change, we set up redirects and check the important pages before launch.' },
      { q: 'Can you redesign my store with my existing logo?', a: 'Yes. We can work with your existing logo and brand colors, or recommend a cleaner direction if the current assets are inconsistent.' },
      { q: 'Do you redesign product pages too?', a: 'Yes. Product pages are usually the highest-impact part of a redesign, so the scope normally includes the product template, images, benefits, shipping clarity and trust elements.' },
      { q: 'How much does a dropshipping store redesign cost?', a: 'It depends on the number of templates and how much custom design work is needed. We quote after reviewing the store. A full new build starts at {{starterPrice}}.' },
      { q: 'Can I use one of your themes instead?', a: 'Yes. If you want a faster starting point, browse our ready-made dropshipping store themes and then ask us to customize the one that fits your niche.' }
    ],
    related: ['dropshipping-store-revamp', 'shopify-dropshipping-store-setup', 'dropshipping-store-maintenance'],
    blogSlugs: ['dropshipping-product-descriptions', 'dropshipping-store-conversion-rate']
  }),
  service({
    slug: 'dropshipping-store-maintenance',
    name: 'Dropshipping Store Maintenance',
    kicker: 'Ongoing store support',
    h1: 'Dropshipping Store Maintenance',
    metaTitle: 'Dropshipping Store Maintenance | Nexatech Dropshipping',
    description: 'Keep your dropshipping store healthy with maintenance for product updates, theme issues, app checks, conversion fixes and order-flow troubleshooting.',
    lead: 'A store needs care after launch. Maintenance covers the small but important work that keeps a shop reliable: product updates, theme fixes, app checks, broken links and conversion tweaks.',
    quickAnswer: 'Dropshipping store maintenance is ongoing support for an existing store. It can include product uploads, theme and layout fixes, app and checkout checks, broken-link repairs, basic CRO tweaks and troubleshooting. Scope and monthly pricing are agreed after a short review.',
    priceNote: 'Maintenance is a custom monthly scope. One-off fixes and revamps are quoted separately; new builds start at {{starterPrice}}.',
    turnaround: 'Monthly or as-needed scope',
    bestFor: 'Store owners who want a reliable contact for fixes and small improvements without hiring a full-time team.',
    deliverables: [
      'Product uploads and listing updates when you send the details',
      'Theme, layout and mobile display fixes',
      'App, checkout and order-flow troubleshooting',
      'Broken link, form and tracking checks',
      'Small conversion improvements agreed in advance',
      'A simple monthly summary of work completed'
    ],
    includes: [
      'A clear scope with response expectations',
      'A prioritized task list instead of vague unlimited work',
      'Checks on the pages and flows customers actually use',
      'Documentation of changes so you know what was touched',
      'Escalation to your platform or app support when needed',
      'No promises of sales or ranking improvements'
    ],
    process: [
      { title: 'Review', text: 'We review your store, current issues and the work you want handled each month.' },
      { title: 'Agree scope', text: 'We define what is included, what is extra and how requests are submitted.' },
      { title: 'Work the queue', text: 'We handle agreed fixes and updates in priority order and keep you updated.' },
      { title: 'Report', text: 'You receive a short summary of what was done and what still needs attention.' }
    ],
    faq: [
      { q: 'What is included in dropshipping store maintenance?', a: 'Typical work includes product updates, theme and layout fixes, app and checkout checks, broken-link repairs, basic CRO tweaks and troubleshooting. The exact monthly scope is agreed after a review.' },
      { q: 'Do you process orders for me?', a: 'No. Maintenance is store support, not order fulfillment. We can help fix order-flow problems, but processing customer orders and supplier issues is a separate arrangement.' },
      { q: 'Can you fix a supplier or app problem?', a: 'We can troubleshoot the store side and coordinate with app or platform support. If the problem is with a supplier account or a third-party service, the provider may need to resolve it.' },
      { q: 'How much does store maintenance cost?', a: 'Maintenance is quoted as a monthly scope based on your store size and the work you need. One-off fixes are quoted separately.' },
      { q: 'Do I need a monthly plan?', a: 'Not necessarily. Some owners only need a one-off revamp or fix. A monthly plan makes sense if you regularly add products, run campaigns or want a consistent contact for store issues.' },
      { q: 'Can maintenance include SEO or ads?', a: 'Basic on-page checks can be included. Ongoing SEO content, link building and paid ads are separate services and should be scoped on their own.' }
    ],
    related: ['dropshipping-store-revamp', 'dropshipping-store-setup-service', 'dropshipping-store-migration'],
    blogSlugs: ['dropshipping-store-seo', 'dropshipping-mistakes-beginners']
  }),
  service({
    slug: 'dropshipping-store-migration',
    name: 'Dropshipping Store Migration',
    kicker: 'Platform migration service',
    h1: 'Dropshipping Store Migration',
    metaTitle: 'Dropshipping Store Migration | Nexatech Dropshipping',
    description: 'Migrate your dropshipping store to Shopify or a new store setup with products, collections, customers, orders, SEO redirects and domain settings handled.',
    lead: 'Moving platforms does not have to mean losing your products, customers or search visibility. A careful migration maps what exists, moves what matters and protects the URLs customers and search engines already know.',
    quickAnswer: 'A dropshipping store migration moves products, collections, customers, orders, content and essential apps to a new platform, then sets up redirects, domain settings, payments and shipping. Most migrations are quoted after reviewing the current platform, product count and data to keep.',
    priceNote: 'Migration scope is quoted after reviewing your current platform and data. New builds start at {{starterPrice}}.',
    turnaround: 'Quoted after review; often 7 to 14 days',
    bestFor: 'Store owners moving from WooCommerce, Wix, BigCommerce or another platform to Shopify, or consolidating multiple stores.',
    deliverables: [
      'Migration audit of products, collections, customers, orders and content',
      'Product and collection transfer with images, variants and descriptions',
      'Customer and order history transfer where the platform export allows it',
      'SEO redirect map for old URLs with a crawl check after launch',
      'Domain, payment, shipping and tax settings review',
      'Pre-launch test order and post-launch checks'
    ],
    includes: [
      'A written list of what will move and what will not',
      'A staging or new-store setup before the live switch',
      'Redirect checks on the highest-value pages',
      'DNS and domain cutover guidance',
      'App and tracking review so analytics keep working',
      'A handover document with the remaining manual checks'
    ],
    process: [
      { title: 'Audit and export', text: 'We review your platform, product count, customer data, apps and current SEO setup.' },
      { title: 'Build the new store', text: 'Products, collections, content and essential settings are moved into the new store.' },
      { title: 'Redirects and testing', text: 'Old URLs are mapped to new ones, then checkout, payments and key flows are tested.' },
      { title: 'Cutover', text: 'We switch the domain, run post-launch checks and hand over the migration notes.' }
    ],
    faq: [
      { q: 'Can you migrate WooCommerce to Shopify?', a: 'Yes. A typical WooCommerce migration moves products, collections, customers, orders where exportable, content and essential SEO redirects into Shopify. The exact scope depends on your data and apps.' },
      { q: 'Will my SEO survive a store migration?', a: 'SEO can be protected by keeping URLs where possible, mapping changed URLs with 301 redirects, preserving titles and descriptions and checking important pages after launch. No migration can guarantee rankings.' },
      { q: 'Do you move customer and order history?', a: 'Customer and order data can often be imported if your current platform provides a usable export. Some platforms or apps restrict what can be exported, so we confirm this during the audit.' },
      { q: 'Can you migrate from Wix, BigCommerce or another platform?', a: 'We review each platform individually. Some migrations need a manual product rebuild because a clean export is not available. You receive a scope and quote after the review.' },
      { q: 'How long does a dropshipping store migration take?', a: 'Most migrations take 7 to 14 days once access and exports are ready. Larger catalogs or complex order data can take longer.' },
      { q: 'What happens to my domain during migration?', a: 'We prepare the new store first, then switch the domain at cutover and check that the main pages and checkout resolve correctly. You keep ownership of the domain throughout.' }
    ],
    related: ['shopify-dropshipping-store-setup', 'dropshipping-store-revamp', 'dropshipping-store-maintenance'],
    blogSlugs: ['shopify-vs-woocommerce-dropshipping', 'dropshipping-store-seo']
  })
];

const SERVICE_BY_SLUG = new Map(SERVICE_PAGES.map((item) => [item.slug, item]));

export function getServicePage(slug) {
  return SERVICE_BY_SLUG.get(String(slug || '').toLowerCase()) || null;
}

export function serviceSitemapEntries() {
  return [
    { loc: '/services', lastmod: '2026-12-20', changefreq: 'monthly', priority: '0.9' },
    ...SERVICE_PAGES.map((item) => ({ loc: '/services/' + item.slug, lastmod: '2026-12-20', changefreq: 'monthly', priority: '0.8' }))
  ];
}

function shell({ title, description, canonical, jsonLdMarkup, body, siteUrl, ogType = 'website', robots = 'index,follow,max-image-preview:large' }) {
  const base = String(siteUrl || SITE_FALLBACK).replace(/\/+$/, '');
  const image = `${base}/og-image.png`;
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
<meta property="og:site_name" content="Nexatech Dropshipping">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(image)}">
<meta name="theme-color" content="#0F183D">
<link rel="icon" type="image/png" href="/favicon.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&family=Space+Grotesk:wght@500;600;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/css/pages.css">
<link rel="stylesheet" href="/css/redesign.css">
${jsonLdMarkup}
</head>
<body class="nx-page">
<header class="nx-head"><div class="container nx-head-inner"><a class="nx-logo" href="/">NEXATECH</a><nav class="nx-nav" aria-label="Primary"><a href="/">Home</a><a href="/pricing">Pricing</a><a href="/themes">Themes</a><a href="/services">Services</a><a href="/tools">Tools</a><a href="/faq">FAQ</a><a class="nx-cta" href="/workspace/signup">Get started</a></nav></div></header>
${body}
<footer class="nx-foot"><div class="container nx-foot-inner"><span>&copy; <span id="year"></span> Nexatech Dropshipping. Serving clients worldwide.</span><span><a href="/privacy.html">Privacy</a> &middot; <a href="/terms.html">Terms</a> &middot; <a href="/services">Services</a> &middot; <a href="/tools">Tools</a> &middot; <a href="/blog">Blog</a> &middot; <a href="/faq">FAQ</a></span></div></footer>
<script>document.getElementById('year').textContent=new Date().getFullYear();</script>
</body>
</html>`;
}

function siteSchema(siteUrl) {
  return [
    {
      '@type': 'Organization',
      '@id': `${siteUrl}/#organization`,
      name: 'Nexatech Dropshipping',
      alternateName: 'Nexatech',
      url: `${siteUrl}/`,
      logo: `${siteUrl}/icons/icon-512.png`,
      email: 'support@nexatechds.com',
      sameAs: ['https://wa.me/447411200927']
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

function serviceOfferCatalog(siteUrl) {
  return {
    '@type': 'OfferCatalog',
    name: 'Dropshipping store build packages',
    itemListElement: [
      { '@type': 'Offer', name: 'Starter Store Build', price: '{{starterPriceNum}}', priceCurrency: 'USD', url: `${siteUrl}/pricing` },
      { '@type': 'Offer', name: 'Pro Store Build', price: '{{proPriceNum}}', priceCurrency: 'USD', url: `${siteUrl}/pricing` },
      { '@type': 'Offer', name: 'Elite Store Build', price: '{{elitePriceNum}}', priceCurrency: 'USD', url: `${siteUrl}/pricing` }
    ]
  };
}

function serviceSchema(serviceItem, siteUrl) {
  const url = `${siteUrl}/services/${serviceItem.slug}`;
  return {
    '@type': 'Service',
    '@id': `${url}#service`,
    name: serviceItem.name,
    serviceType: serviceItem.name,
    description: serviceItem.description,
    url,
    provider: { '@id': `${siteUrl}/#organization` },
    areaServed: 'Worldwide',
    hasOfferCatalog: serviceOfferCatalog(siteUrl)
  };
}

function productSchema(serviceItem, siteUrl) {
  const url = `${siteUrl}/services/${serviceItem.slug}`;
  return {
    '@type': 'Product',
    '@id': `${url}#product`,
    name: `${serviceItem.name} Package`,
    description: serviceItem.description,
    brand: { '@type': 'Brand', name: 'Nexatech Dropshipping' },
    image: `${siteUrl}/og-image.png`,
    offers: {
      '@type': 'AggregateOffer',
      priceCurrency: 'USD',
      lowPrice: '{{starterPriceNum}}',
      highPrice: '{{elitePriceNum}}',
      offerCount: 3,
      url: `${siteUrl}/pricing`
    }
  };
}

function faqSchema(faq, url) {
  return {
    '@type': 'FAQPage',
    '@id': `${url}#faq`,
    mainEntity: faq.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a }
    }))
  };
}

function breadcrumbSchema(items, siteUrl) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url ? `${siteUrl}${item.url}` : undefined
    }))
  };
}

function relatedServiceCards(serviceItem, siteUrl) {
  const related = serviceItem.related.map(getServicePage).filter(Boolean);
  if (!related.length) return '';
  return `<section aria-labelledby="related-services-title" style="margin-top:44px">
    <h2 class="nx-h2" id="related-services-title">Related dropshipping services</h2>
    <div class="nx-grid nx-grid-3">
      ${related.map((item) => `<article class="nx-card">
        <span class="nx-tag">${esc(item.kicker)}</span>
        <h3 class="nx-h3"><a href="/services/${esc(item.slug)}">${esc(item.name)}</a></h3>
        <p class="nx-muted">${esc(item.description)}</p>
        <a class="nx-btn-ghost" href="/services/${esc(item.slug)}">View service</a>
      </article>`).join('\n')}
    </div>
  </section>`;
}

function blogLinks(serviceItem, siteUrl) {
  const links = [
    { href: '/services', label: 'All services' },
    { href: '/pricing', label: 'Packages and pricing' },
    { href: '/themes', label: 'Ready-made themes' },
    { href: '/tools', label: 'Free store calculators' },
    { href: '/faq', label: 'Setup FAQ' },
    { href: '/blog/countries', label: 'Country guides' }
  ];
  const slugs = Array.isArray(serviceItem.blogSlugs) ? serviceItem.blogSlugs : [];
  const guides = slugs.map((slug) => `<a href="/blog/${esc(slug)}">${esc(slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()))}</a>`).join(' &middot; ');
  return `<section class="nx-card" style="margin-top:30px">
    <h2 class="nx-h3" style="margin-top:0">Useful next reads and tools</h2>
    <p class="nx-muted">${links.map((link) => `<a href="${esc(link.href)}">${esc(link.label)}</a>`).join(' &middot; ')}</p>
    ${guides ? `<p class="nx-muted">Related guides: ${guides}</p>` : ''}
  </section>`;
}

export function renderServicesHub(siteUrlInput) {
  const siteUrl = String(siteUrlInput || SITE_FALLBACK).replace(/\/+$/, '');
  const canonical = `${siteUrl}/services`;
  const title = 'Dropshipping Store Services: Setup, Revamp, Migration | Nexatech Dropshipping';
  const description = 'Compare Nexatech dropshipping store services: done-for-you store setup, Shopify builds, revamps, redesigns, maintenance and migrations.';
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      ...siteSchema(siteUrl),
      {
        '@type': 'CollectionPage',
        '@id': `${canonical}#webpage`,
        url: canonical,
        name: 'Dropshipping Store Services',
        description,
        isPartOf: { '@id': `${siteUrl}/#website` },
        inLanguage: 'en'
      },
      breadcrumbSchema([{ name: 'Home', url: '/' }, { name: 'Services', url: '/services' }], siteUrl),
      {
        '@type': 'ItemList',
        name: 'Nexatech dropshipping store services',
        itemListElement: SERVICE_PAGES.map((item, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          item: serviceSchema(item, siteUrl)
        }))
      },
      faqSchema([
        { q: 'Which dropshipping store service do I need?', a: 'Choose a done-for-you build if you are starting from zero, a revamp or redesign if you already have traffic but weak conversion, a migration if you are changing platforms, and maintenance if you need ongoing fixes.' },
        { q: 'Can I combine services?', a: 'Yes. A common path is a new build followed by maintenance, or a revamp followed by a redesign. Tell us what is already working and what is blocking growth.' },
        { q: 'Do you guarantee sales?', a: 'No. We build and improve the store, but results depend on your offer, traffic and follow-through. We do not guarantee revenue or income.' }
      ], canonical)
    ]
  };
  const body = `<main class="nx-main">
  <div class="container">
    <nav class="nx-breadcrumbs" aria-label="Breadcrumb"><a href="/">Home</a> / Services</nav>
    <p class="nx-kicker">Dropshipping Store Services</p>
    <h1 class="nx-h1">Dropshipping Store Services Built Around Where You Are Now</h1>
    <p class="nx-lead">Starting from zero, fixing a store that is not converting, moving platforms or keeping an existing shop healthy: choose the scope that matches the job instead of paying for work you do not need.</p>
    <div class="nx-card" style="margin-top:22px">
      <strong>Quick answer:</strong> Most new owners need a <a href="/services/done-for-you-dropshipping-store">done-for-you dropshipping store</a>. Existing stores usually start with a <a href="/services/dropshipping-store-revamp">revamp</a> or <a href="/services/dropshipping-store-redesign">redesign</a>. Platform moves use <a href="/services/dropshipping-store-migration">migration</a>, and ongoing fixes use <a href="/services/dropshipping-store-maintenance">maintenance</a>.
    </div>
    <div class="nx-grid nx-grid-2" style="margin-top:24px">
      ${SERVICE_PAGES.map((item) => `<article class="nx-card">
        <span class="nx-tag">${esc(item.kicker)}</span>
        <h2 class="nx-h3"><a href="/services/${esc(item.slug)}">${esc(item.name)}</a></h2>
        <p class="nx-muted">${esc(item.description)}</p>
        <p class="nx-muted" style="font-size:13px"><strong>Best for:</strong> ${esc(item.bestFor)}</p>
        <p><a class="nx-btn" href="/services/${esc(item.slug)}">Explore ${esc(item.name)}</a></p>
      </article>`).join('\n')}
    </div>
    <h2 class="nx-h2">How every engagement starts</h2>
    <div class="nx-grid nx-grid-3">
      <div class="nx-card"><span class="nx-tag">01</span><h3 class="nx-h3">Short conversation</h3><p class="nx-muted">Tell us what you have, what is not working and what you want the store to do.</p></div>
      <div class="nx-card"><span class="nx-tag">02</span><h3 class="nx-h3">Written scope</h3><p class="nx-muted">You get the deliverables, timeline, price and ownership terms before any work starts.</p></div>
      <div class="nx-card"><span class="nx-tag">03</span><h3 class="nx-h3">Build and handover</h3><p class="nx-muted">We do the agreed work in your account, test it and show you how to manage it.</p></div>
    </div>
    <h2 class="nx-h2">Not sure which service fits?</h2>
    <p>Compare <a href="/pricing">dropshipping store setup packages</a>, browse <a href="/themes">ready-made themes</a>, read the <a href="/faq">setup FAQ</a>, or use the free <a href="/tools">dropshipping calculators</a> to check your numbers before you commit.</p>
    <p><a class="nx-btn" href="/workspace/signup">Get started</a> <a class="nx-btn-ghost" href="/pricing">Compare Pricing</a></p>
    <section class="nx-card" style="margin-top:30px">
      <h2 class="nx-h3" style="margin-top:0">More from Nexatech</h2>
      <p class="nx-muted"><a href="/blog">Dropshipping guides</a> &middot; <a href="/blog/countries">Country guides</a> &middot; <a href="/why-nexatech">Why Nexatech</a> &middot; <a href="/nexatech-message">Windows app</a></p>
    </section>
  </div>
</main>`;
  return shell({ title, description, canonical, jsonLdMarkup: jsonLd(graph), body, siteUrl });
}

export function renderServicePage(serviceItem, siteUrlInput) {
  const siteUrl = String(siteUrlInput || SITE_FALLBACK).replace(/\/+$/, '');
  const canonical = `${siteUrl}/services/${serviceItem.slug}`;
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      ...siteSchema(siteUrl),
      {
        '@type': 'WebPage',
        '@id': `${canonical}#webpage`,
        url: canonical,
        name: serviceItem.h1,
        description: serviceItem.description,
        isPartOf: { '@id': `${siteUrl}/#website` },
        about: { '@id': `${canonical}#service` },
        inLanguage: 'en'
      },
      breadcrumbSchema([
        { name: 'Home', url: '/' },
        { name: 'Services', url: '/services' },
        { name: serviceItem.name, url: `/services/${serviceItem.slug}` }
      ], siteUrl),
      serviceSchema(serviceItem, siteUrl),
      productSchema(serviceItem, siteUrl),
      faqSchema(serviceItem.faq, canonical)
    ]
  };
  const body = `<main class="nx-main">
  <div class="container">
    <nav class="nx-breadcrumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/services">Services</a> / ${esc(serviceItem.name)}</nav>
    <p class="nx-kicker">${esc(serviceItem.kicker)}</p>
    <h1 class="nx-h1">${esc(serviceItem.h1)}</h1>
    <p class="nx-lead">${esc(serviceItem.lead)}</p>
    <p style="margin-top:22px"><a class="nx-btn" href="/workspace/signup">Get started</a> <a class="nx-btn-ghost" href="/pricing">Compare Pricing</a> <a class="nx-btn-ghost" href="/services">All Services</a></p>
    <div class="nx-card" style="margin-top:24px">
      <strong>Quick answer:</strong> ${esc(serviceItem.quickAnswer)}
    </div>
    <div class="nx-grid nx-grid-3" style="margin-top:22px">
      <div class="nx-card"><span class="nx-tag">Price from</span><p class="nx-price" style="font-size:24px;margin:8px 0 0">{{starterPrice}}</p><p class="nx-muted" style="font-size:13px">${esc(serviceItem.priceNote)}</p></div>
      <div class="nx-card"><span class="nx-tag">Timeline</span><p class="nx-h3" style="margin:10px 0 0">${esc(serviceItem.turnaround)}</p><p class="nx-muted" style="font-size:13px">Scope and approvals affect the final schedule.</p></div>
      <div class="nx-card"><span class="nx-tag">Best for</span><p style="margin:10px 0 0;font-weight:600">${esc(serviceItem.bestFor)}</p></div>
    </div>
    <h2 class="nx-h2">What you get</h2>
    <ul class="nx-list">
      ${serviceItem.deliverables.map((item) => `<li>${esc(item)}</li>`).join('\n      ')}
    </ul>
    <h2 class="nx-h2">What is included in the scope</h2>
    <div class="nx-grid nx-grid-2">
      ${serviceItem.includes.map((item) => `<div class="nx-card"><p style="margin:0">${esc(item)}</p></div>`).join('\n      ')}
    </div>
    <h2 class="nx-h2">How the project works</h2>
    <div class="nx-grid nx-grid-2">
      ${serviceItem.process.map((step, index) => `<div class="nx-card"><span class="nx-tag">0${index + 1}</span><h3 class="nx-h3">${esc(step.title)}</h3><p class="nx-muted" style="margin-bottom:0">${esc(step.text)}</p></div>`).join('\n      ')}
    </div>
    <h2 class="nx-h2">Pricing and scope</h2>
    <p>${esc(serviceItem.priceNote)} Current build packages are {{priceList}}. Every package is a done-for-you build, and custom work such as a revamp, migration or maintenance plan is quoted after a short review.</p>
    <p>Not sure which tier fits? Compare the <a href="/pricing">package details</a>, check the <a href="/faq">setup FAQ</a>, or <a href="/messages">send us a message</a> with your niche, target country and budget.</p>
    <h2 class="nx-h2">Frequently asked questions</h2>
    <div class="nx-faq">
      ${serviceItem.faq.map((item) => `<details><summary>${esc(item.q)}</summary><div class="nx-answer">${esc(item.a)}</div></details>`).join('\n      ')}
    </div>
    ${relatedServiceCards(serviceItem, siteUrl)}
    ${blogLinks(serviceItem, siteUrl)}
    <p style="margin-top:28px"><a class="nx-btn" href="/workspace/signup">Get started</a> <a class="nx-btn-ghost" href="/pricing">View Pricing &amp; Order</a></p>
  </div>
</main>`;
  return shell({ title: serviceItem.metaTitle, description: serviceItem.description, canonical, jsonLdMarkup: jsonLd(graph), body, siteUrl });
}
