import type { MetadataRoute } from "next";

import { SITE_URL } from "@/constant";
import { DOC_PAGES, docHref } from "@/lib/docs/pages";
import { available } from "@/lib/features";
import { getFeatures } from "@/lib/features-server";
import { LEGAL, LEGAL_PAGES, legalHref } from "@/lib/legal/pages";

/**
 * The public pages search engines should find: the docs (not those whose feature is off), sign-up,
 * the status page and (once approved) the legal pages.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const features = await getFeatures();
  return [
    ...available(DOC_PAGES, features).map((page) => ({
      url: `${SITE_URL}${docHref(page.slug)}`,
      changeFrequency: "weekly" as const,
      priority: page.slug === "" ? 1 : page.slug === "quickstart" ? 0.9 : 0.7,
    })),
    { url: `${SITE_URL}/auth/signup`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${SITE_URL}/status`, changeFrequency: "always", priority: 0.5 },
    ...(LEGAL.approved
      ? LEGAL_PAGES.map((page) => ({
          url: `${SITE_URL}${legalHref(page.slug)}`,
          changeFrequency: "yearly" as const,
          priority: 0.3,
        }))
      : []),
  ];
}
