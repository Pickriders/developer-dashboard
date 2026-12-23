import { API_URL } from "@/constant";

import { NO_FEATURES, parseFeatures, type DeveloperFeatures } from "./features";

/** How often a docs page asks the API again, in seconds: a flag flipped in the admin shows within this. */
export const FEATURES_REVALIDATE_S = 60;

/**
 * Server only (it uses Next's fetch cache). Which developer features are on, read on the server for the public docs. Like the status page it
 * calls the API directly (the dashboard proxy needs a session, and Next caches fetch, not axios), and
 * it's cached for FEATURES_REVALIDATE_S so the docs stay static between checks. If the API can't be
 * reached, every feature is off.
 */
export async function getFeatures(): Promise<DeveloperFeatures> {
  try {
    const res = await fetch(`${API_URL}/developer/api/v1/dashboard/features`, {
      next: { revalidate: FEATURES_REVALIDATE_S },
    });
    if (!res.ok) return NO_FEATURES;
    return parseFeatures(await res.json());
  } catch {
    return NO_FEATURES;
  }
}
