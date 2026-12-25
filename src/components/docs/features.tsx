"use client";

import * as React from "react";

import { FEATURES, NO_FEATURES, isAvailable, type DeveloperFeature, type DeveloperFeatures } from "@/lib/features";

const FeaturesContext = React.createContext<DeveloperFeatures>(NO_FEATURES);

/** Hands the docs layout's server-read features to the client parts (the sidebar, search, notes). */
export function FeaturesProvider({ features, children }: { features: DeveloperFeatures; children: React.ReactNode }) {
  return <FeaturesContext.Provider value={features}>{children}</FeaturesContext.Provider>;
}

export function useFeatures(): DeveloperFeatures {
  return React.useContext(FeaturesContext);
}

/** "Not available yet" beside a mention of a feature that's off; nothing while it's on. */
export function FeatureNote({ feature }: { feature: DeveloperFeature }) {
  const features = useFeatures();
  if (isAvailable(features, feature)) return null;
  return (
    <span
      title={FEATURES[feature].unavailable}
      className="ml-1.5 inline-flex whitespace-nowrap rounded-full bg-surface-muted px-2 py-0.5 align-middle text-xs font-semibold text-fg-muted"
    >
      Not available yet
    </span>
  );
}

/**
 * A part of a page that only makes sense while `feature` is on (a section, an example): shown while it's
 * on, `fallback` (or nothing) while it's off. For a whole page, give the page a `feature` in DOC_PAGES instead.
 */
export function WhenAvailable({
  feature,
  fallback = null,
  children,
}: {
  feature: DeveloperFeature;
  fallback?: React.ReactNode;
  children: React.ReactNode;
}) {
  return <>{isAvailable(useFeatures(), feature) ? children : fallback}</>;
}
