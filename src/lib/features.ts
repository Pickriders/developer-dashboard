import type { DeveloperFeaturesDto } from "@/services/apiService";

/**
 * Developer features behind a feature flag that Pickriders staff turn on and off in the admin console.
 * The backend serves which are on (GET /developer/api/v1/dashboard/features); the docs hide a page
 * whose feature is off and mark mentions of it "not available yet". A new developer-facing flag in
 * backend-api (`developerFeature` in feature-flags.registry.ts) adds a property here once the client
 * is regenerated; give it a line in FEATURES.
 */
export type DeveloperFeatures = DeveloperFeaturesDto;
export type DeveloperFeature = keyof DeveloperFeatures;

/** Off until the API says otherwise, as the backend's flags default: never advertise what may not work. */
export const NO_FEATURES: DeveloperFeatures = { bidding: false };

/** How each feature is named when it isn't available. */
export const FEATURES: Record<DeveloperFeature, { name: string; unavailable: string }> = {
  bidding: {
    name: "Bidding",
    unavailable:
      "Bidding isn't available yet: an order with pricing.mode bidding or auto is refused. Orders take the quoted price (mode fixed).",
  },
};

/** Whether something tied to `feature` (none: always) is available now. */
export function isAvailable(features: DeveloperFeatures, feature?: DeveloperFeature): boolean {
  return !feature || features[feature] === true;
}

/** Only the items whose feature is on. */
export function available<T extends { feature?: DeveloperFeature }>(items: T[], features: DeveloperFeatures): T[] {
  return items.filter((item) => isAvailable(features, item.feature));
}

/** The feature an API route belongs to, by its path: the offer routes are bidding's. */
export function endpointFeature(path: string): DeveloperFeature | undefined {
  return path.includes("/offers") ? "bidding" : undefined;
}

/** Reads the API's answer, keeping only known features as booleans; anything else is off. */
export function parseFeatures(body: unknown): DeveloperFeatures {
  const value = (body ?? {}) as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(NO_FEATURES).map((key) => [key, value[key] === true]),
  ) as unknown as DeveloperFeatures;
}
