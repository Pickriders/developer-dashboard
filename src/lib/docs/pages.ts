import { ERROR_CODES } from "./errors";
import { EVENT_DOCS, eventSlug } from "./events";
import { referenceGroups } from "./openapi";
import type { DeveloperFeature } from "../features";

/** The food delivery tutorial's parts, in order (their content is in docs/_content/tutorial.tsx). */
const TUTORIAL_PAGES: DocPage[] = [
  [
    "setup",
    "1. Set up the app",
    "Create the Next.js app, add your test key and check it's connected.",
    ["create-next-app", "env", "api key"],
  ],
  [
    "delivery-fee",
    "2. Show the delivery fee",
    "Price the delivery with a quote and show it at checkout.",
    ["quote", "price", "checkout", "kobo"],
  ],
  [
    "book-a-rider",
    "3. Book a rider",
    "Book at the quoted price when the customer pays, and call the rider when the food is ready.",
    ["book", "dispatch", "manual", "idempotency", "kitchen"],
  ],
  [
    "live-tracking",
    "4. Show the delivery live",
    "A page where the customer watches their delivery, with no key in the browser.",
    ["tracking", "live", "trackDelivery", "eta"],
  ],
  [
    "webhooks",
    "5. Keep up with webhooks",
    "Receive Pickriders events so your records follow every rider, locally through a tunnel.",
    ["webhooks", "tunnel", "cloudflared", "signature"],
  ],
  [
    "when-things-go-wrong",
    "6. When things go wrong",
    "Book again when nobody takes a delivery, handle cancellations, and rehearse failures.",
    ["failed", "rebook", "cancel", "no_riders", "scenario"],
  ],
  [
    "go-live",
    "7. Go live",
    "Live access, the wallet, a low-balance alert, live webhooks and the switch to a live key.",
    ["go live", "live key", "wallet", "production"],
  ],
].map(([slug, title, description, keywords]) => ({
  slug: `tutorials/food-delivery/${slug}`,
  title: title as string,
  description: description as string,
  section: "Tutorials" as const,
  keywords: [...(keywords as string[]), "tutorial", "food delivery"],
}));

/**
 * Every docs page, in reading order. The sidebar, search, the sitemap, "Next" links and each page's
 * metadata all come from here, so a page exists once. `slug` "" is /docs itself.
 */
export type DocPage = {
  slug: string;
  /** The sidebar and the page's h1. */
  title: string;
  /** One plain sentence: the search result, the meta description and the social card. */
  description: string;
  section: "Get started" | "The basics" | "Guides" | "SDKs" | "Tutorials" | "Reference" | "Updates";
  /** Searchable and in the sitemap, but not listed in the sidebar (one page per event). */
  hidden?: boolean;
  /** Words people search with that aren't in the title or description. */
  keywords: string[];
  /** A feature behind a flag: while it's off the page leaves the sidebar, search, sitemap and Next links. */
  feature?: DeveloperFeature;
};

export const DOC_PAGES: DocPage[] = [
  {
    slug: "",
    title: "Start here",
    description: "Send your first delivery with the Pickriders API in three small steps.",
    section: "Get started",
    keywords: ["introduction", "overview", "welcome", "home", "what is pickriders"],
  },
  {
    slug: "quickstart",
    title: "Your first delivery",
    description: "Get a test key, ask for a price, book the order and watch it get delivered. About 10 minutes.",
    section: "Get started",
    keywords: ["quickstart", "tutorial", "first order", "curl", "node", "python", "php", "example"],
  },
  {
    slug: "test-and-live",
    title: "Test mode and live mode",
    description: "Test mode is a safe playground with play money and a pretend rider. Live mode sends real riders.",
    section: "Get started",
    keywords: ["sandbox", "test keys", "go live", "live access", "approval", "play money"],
  },
  {
    slug: "authentication",
    title: "API keys",
    description: "Every request carries your secret key. Here is how to send it and keep it safe.",
    section: "Get started",
    keywords: [
      "authentication",
      "authorization",
      "bearer",
      "sk_test",
      "sk_live",
      "secret",
      "roll",
      "revoke",
      "ip allowlist",
    ],
  },
  {
    slug: "webhooks",
    title: "Webhooks",
    description:
      "Let Pickriders tell your server the moment an order moves, and check each message really came from us.",
    section: "The basics",
    keywords: ["events", "notifications", "callback", "signature", "Pickriders-Signature", "hmac", "retries", "whsec"],
  },
  {
    slug: "errors",
    title: "Errors",
    description: "What every error means and how to fix it, by its code.",
    section: "The basics",
    keywords: [
      // Every code, so searching "quote_expired" finds the page.
      ...ERROR_CODES.map((e) => e.code),
      "error codes",
      "status codes",
      "400",
      "401",
      "402",
      "403",
      "404",
      "409",
      "429",
      "500",
      "request id",
      "troubleshooting",
    ],
  },
  {
    slug: "money",
    title: "Money",
    description: "Amounts are whole numbers in kobo: 350000 means ₦3,500.00.",
    section: "The basics",
    keywords: ["kobo", "naira", "ngn", "currency", "amounts", "wallet", "price"],
  },
  {
    slug: "idempotency",
    title: "Retrying safely",
    description: "Send an Idempotency-Key and a retried request is never done twice, even if the network fails.",
    section: "The basics",
    keywords: ["idempotency", "idempotency-key", "retry", "duplicate", "timeout", "Idempotent-Replayed"],
  },
  {
    slug: "pagination",
    title: "Pages of results",
    description: "Lists come a page at a time, newest first. Here's how to get the next page, or all of them.",
    section: "The basics",
    keywords: ["pagination", "paging", "limit", "starting_after", "ending_before", "has_more", "list"],
  },
  {
    slug: "rate-limits",
    title: "Rate limits",
    description:
      "How many requests each key can send, the headers that say where you stand, and what to do at the limit.",
    section: "The basics",
    keywords: ["rate limit", "429", "throttle", "Retry-After", "RateLimit-Remaining", "too many requests"],
  },
  {
    slug: "ids",
    title: "IDs",
    description: "Every object has an id whose first letters say what it is, like ord_ for an order.",
    section: "The basics",
    keywords: ["id", "ids", "prefix", "ord_", "quo_", "evt_", "reference", "identifier"],
  },
  {
    slug: "guides/going-live",
    title: "Creating an account and going live",
    description: "From sign-up to real deliveries: verify, ask for live access, and switch your keys.",
    section: "Guides",
    keywords: ["live access", "approval", "verify", "sign up", "live_status"],
  },
  {
    slug: "guides/funding-the-wallet",
    title: "Funding the wallet",
    description: "Play money in test mode; card, bank transfer or auto top-up in live mode.",
    section: "Guides",
    keywords: ["wallet", "top up", "paystack", "bank transfer", "auto top-up", "balance", "funding"],
  },
  {
    slug: "guides/quotes-and-pricing",
    title: "Quotes and pricing",
    description: "What a quote holds, how long, how its price is worked out, and how it becomes your order's.",
    section: "Guides",
    keywords: [
      "quote",
      "price",
      "recommended_price",
      "service area",
      "expires",
      "fee",
      "how prices are calculated",
      "pricing formula",
      "per km",
      "fuel",
      "minimum",
      "service charge",
    ],
  },
  {
    slug: "guides/rider-pricing",
    title: "Choosing how riders are priced",
    description: "Fixed price, bidding or auto: who sets the rider's fee on each order, and how to ask for one.",
    section: "Guides",
    keywords: [
      "pricing mode",
      "pricing.mode",
      "fixed price",
      "fixed",
      "bidding",
      "auto",
      "auto_accept",
      "strategy",
      "first offer",
      "lowest offer",
      "max_amount",
      "budget",
    ],
  },
  {
    slug: "guides/delivery-types",
    title: "Single, batch and bulk deliveries",
    description: "One stop, many drop-offs, or many pickups, and when a contact is needed.",
    section: "Guides",
    keywords: ["single", "batch", "bulk", "multiple stops", "errand", "contact", "drop-off", "pickup"],
  },
  {
    slug: "guides/scheduling",
    title: "Scheduling",
    description: "Book now, deliver later: from 1 hour to 30 days ahead, and moving it.",
    section: "Guides",
    keywords: ["schedule", "scheduled_for", "reschedule", "later", "future"],
  },
  {
    slug: "guides/bidding",
    title: "Bidding",
    description: "Let riders offer their price, then accept the one you want.",
    section: "Guides",
    keywords: ["bidding", "offers", "accept", "max_amount", "auto accept"],
    feature: "bidding",
  },
  {
    slug: "guides/tracking-and-proof",
    title: "Tracking and proof of delivery",
    description: "Where the rider is, links for your customer, and proof each parcel arrived.",
    section: "Guides",
    keywords: ["tracking", "eta", "tracking link", "proof", "confirmation code", "delivered"],
  },
  {
    slug: "guides/cancellations",
    title: "Refunds, cancellations and disputes",
    description: "What you get back when an order is cancelled, and how to report a damaged, missing or late delivery.",
    section: "Guides",
    keywords: [
      "cancel",
      "refund",
      "failed",
      "charged",
      "cancellation",
      "dispute",
      "damaged",
      "missing",
      "late",
      "no-show",
      "wrong person",
      "compensation",
      "claim",
      "support",
    ],
  },
  {
    slug: "guides/go-live-checklist",
    title: "Going-live checklist",
    description: "Ten things to check before your first real delivery.",
    section: "Guides",
    keywords: ["checklist", "launch", "production", "go live", "ready"],
  },
  {
    slug: "sdks",
    title: "Node.js SDK",
    description:
      "Book deliveries and follow them to the door in TypeScript or JavaScript, on your server and in the browser.",
    section: "SDKs",
    keywords: [
      "sdk",
      "npm",
      "pickriders",
      "node",
      "nodejs",
      "typescript",
      "javascript",
      "library",
      "install",
      "client",
    ],
  },
  {
    slug: "sdks/node",
    title: "Node.js servers",
    description: "Book from your routes and receive webhooks with Express, Fastify, NestJS or plain Node.",
    section: "SDKs",
    keywords: ["express", "fastify", "nestjs", "node:http", "backend", "server", "worker", "raw body", "nodeHandler"],
  },
  {
    slug: "sdks/nextjs",
    title: "Next.js",
    description: "Server Actions to book, a route handler for webhooks, and a live tracking page.",
    section: "SDKs",
    keywords: ["next", "nextjs", "app router", "server actions", "route handler", "vercel", "edge", "pages router"],
  },
  {
    slug: "sdks/react",
    title: "React",
    description: "A useDelivery hook that follows a delivery on screen, from its tracking link.",
    section: "SDKs",
    keywords: ["react", "hook", "useDelivery", "useSyncExternalStore", "component", "strict mode"],
  },
  {
    slug: "sdks/vue",
    title: "Vue and Nuxt",
    description: "A composable that follows a delivery, and a Nuxt server route for webhooks.",
    section: "SDKs",
    keywords: ["vue", "nuxt", "composable", "useDelivery", "h3", "server route"],
  },
  {
    slug: "sdks/svelte",
    title: "Svelte and SvelteKit",
    description: "A store that follows a delivery, and SvelteKit actions and endpoints for booking and webhooks.",
    section: "SDKs",
    keywords: ["svelte", "sveltekit", "store", "readable", "+server.ts", "form action"],
  },
  {
    slug: "sdks/browser",
    title: "Plain JavaScript in the browser",
    description: "Follow a delivery from its tracking link with no framework and no build step.",
    section: "SDKs",
    keywords: ["browser", "client", "pickriders/client", "trackDelivery", "cdn", "esm.sh", "vanilla", "tracking link"],
  },
  {
    slug: "sdks/testing",
    title: "Testing your integration",
    description: "Play the rider, rehearse failures, test your webhook route, and run tests with no network.",
    section: "SDKs",
    keywords: ["test", "testing", "advance", "scenario", "no_riders", "generateTestHeader", "mock", "fetch", "ci"],
  },
  {
    slug: "sdks/reference",
    title: "SDK reference",
    description: "Every method, option, event, error and type in the Pickriders SDK.",
    section: "SDKs",
    keywords: ["reference", "methods", "options", "tracker", "until", "done", "webhooks", "errors", "types", "api"],
  },
  {
    slug: "tutorials/food-delivery",
    title: "Build a food delivery app",
    description:
      "A Next.js app from checkout to the customer's door: prices, booking, live tracking, webhooks and going live.",
    section: "Tutorials",
    keywords: ["tutorial", "example app", "food delivery", "restaurant", "next.js", "end to end", "walkthrough"],
  },
  ...TUTORIAL_PAGES,
  {
    slug: "api",
    title: "API reference",
    description: "Every request the Pickriders API accepts, with Try it, the OpenAPI file and a Postman collection.",
    section: "Reference",
    keywords: ["api reference", "endpoints", "routes", "openapi", "postman", "swagger", "download"],
  },
  // One page per part of the API, generated from the API document (step 12.2).
  ...referenceGroups().map((group): DocPage => ({
    slug: `api/${group.slug}`,
    title: group.name,
    description: `${group.description || group.name}: ${group.endpoints.length} endpoint${group.endpoints.length === 1 ? "" : "s"}, with every field and Try it.`,
    section: "Reference",
    keywords: group.endpoints.flatMap((e) => [e.path, e.op.summary ?? "", e.op.operationId ?? ""]),
  })),
  {
    slug: "events",
    title: "Events",
    description: "Every event Pickriders sends your webhooks, each with when it's sent and a full example.",
    section: "Reference",
    keywords: ["events", "webhook events", "event types", ...EVENT_DOCS.map((e) => e.type)],
  },
  ...EVENT_DOCS.map((e): DocPage => ({
    slug: `events/${eventSlug(e.type)}`,
    title: e.type,
    description: `${e.when} The ${e.type} event, with what it holds and a full example.`,
    section: "Reference",
    keywords: [e.type, e.kind, "event", "webhook"],
    hidden: true,
    ...(e.feature && { feature: e.feature }),
  })),
  {
    slug: "changelog",
    title: "Changelog",
    description: "Every change to the Pickriders API and these docs, newest first.",
    section: "Updates",
    keywords: ["changelog", "release notes", "what's new", "updates", "changes"],
  },
  {
    slug: "versioning",
    title: "Versioning and deprecation",
    description:
      "What can change at any time, what needs a new version, and the 6 months' notice before anything breaks.",
    section: "Updates",
    keywords: ["versioning", "deprecation", "breaking changes", "v1", "v2", "policy", "sunset"],
  },
];

export const SECTIONS = ["Get started", "The basics", "Guides", "SDKs", "Tutorials", "Reference", "Updates"] as const;

export const docHref = (slug: string) => (slug ? `/docs/${slug}` : "/docs");

export const findDoc = (slug: string) => DOC_PAGES.find((p) => p.slug === slug);

/** The page after this one, for the "Next" link at the bottom. */
/** The pages before and after `slug` in reading order, among `pages` (those available, say). */
export function neighbours(slug: string, pages: DocPage[] = DOC_PAGES) {
  const i = pages.findIndex((p) => p.slug === slug);
  if (i === -1) return { previous: null, next: null };
  return { previous: pages[i - 1] ?? null, next: pages[i + 1] ?? null };
}

/**
 * Pages matching a search, best first: the title counts most, then keywords, then the description.
 * Every word typed must match somewhere.
 */
export function searchDocs(query: string, pages: DocPage[] = DOC_PAGES): DocPage[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const scored = pages.map((page) => {
    const title = page.title.toLowerCase();
    const keywords = page.keywords.join(" ").toLowerCase();
    const description = page.description.toLowerCase();
    let score = 0;
    for (const word of words) {
      const s = title.startsWith(word)
        ? 6
        : title.includes(word)
          ? 4
          : keywords.includes(word)
            ? 3
            : description.includes(word)
              ? 1
              : 0;
      if (!s) return { page, score: 0 };
      score += s;
    }
    return { page, score };
  });
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((s) => s.page);
}
