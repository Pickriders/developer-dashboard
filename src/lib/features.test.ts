import { DOC_PAGES, neighbours, searchDocs } from "./docs/pages";
import { EVENT_DOCS } from "./docs/events";
import { ERROR_GROUPS } from "./docs/errors";
import { NO_FEATURES, available, endpointFeature, isAvailable, parseFeatures } from "./features";

const ON = { bidding: true };
const OFF = NO_FEATURES;

describe("parseFeatures", () => {
  it("keeps known features that are exactly true", () => {
    expect(parseFeatures({ bidding: true })).toEqual({ bidding: true });
  });

  it("treats anything else, or nothing, as off", () => {
    expect(parseFeatures({ bidding: "yes" })).toEqual({ bidding: false });
    expect(parseFeatures({})).toEqual({ bidding: false });
    expect(parseFeatures(null)).toEqual({ bidding: false });
    expect(parseFeatures({ bidding: true, surprise: true })).toEqual({ bidding: true });
  });

  it("starts everything off", () => {
    expect(Object.values(NO_FEATURES).every((on) => on === false)).toBe(true);
  });
});

describe("isAvailable / available", () => {
  it("always shows what has no feature, and a feature's items only while it's on", () => {
    expect(isAvailable(OFF)).toBe(true);
    expect(isAvailable(OFF, "bidding")).toBe(false);
    expect(isAvailable(ON, "bidding")).toBe(true);
    const items = [{ id: 1 }, { id: 2, feature: "bidding" as const }];
    expect(available(items, OFF).map((i) => i.id)).toEqual([1]);
    expect(available(items, ON).map((i) => i.id)).toEqual([1, 2]);
  });
});

describe("endpointFeature", () => {
  it("puts the offer routes under bidding, and nothing else", () => {
    expect(endpointFeature("/orders/{id}/offers")).toBe("bidding");
    expect(endpointFeature("/orders/{id}/offers/{offer_id}/accept")).toBe("bidding");
    expect(endpointFeature("/orders/{id}")).toBeUndefined();
    expect(endpointFeature("/quotes")).toBeUndefined();
  });
});

describe("bidding in the docs", () => {
  it("ties the Bidding guide, the offer events and the offer errors to the bidding feature", () => {
    expect(DOC_PAGES.find((p) => p.slug === "guides/bidding")?.feature).toBe("bidding");
    expect(EVENT_DOCS.filter((e) => e.feature === "bidding").map((e) => e.type)).toEqual([
      "order.offer.created",
      "order.offer.expired",
    ]);
    expect(
      ERROR_GROUPS.flatMap((g) => g.codes)
        .filter((e) => e.feature === "bidding")
        .map((e) => e.code)
        .sort(),
    ).toEqual(["offer_not_found", "offer_not_open", "order_not_bidding"]);
  });

  it("leaves the Bidding guide out of search while bidding is off", () => {
    expect(searchDocs("bidding", available(DOC_PAGES, OFF)).map((p) => p.slug)).not.toContain("guides/bidding");
    expect(searchDocs("bidding", available(DOC_PAGES, ON)).map((p) => p.slug)).toContain("guides/bidding");
  });

  it("skips the Bidding guide in Next and Previous links while bidding is off", () => {
    const off = available(DOC_PAGES, OFF);
    expect(neighbours("guides/scheduling", off).next?.slug).not.toBe("guides/bidding");
    expect(neighbours("guides/scheduling", available(DOC_PAGES, ON)).next?.slug).toBe("guides/bidding");
  });

  it("has no Next or Previous for a page not in the list", () => {
    expect(neighbours("guides/bidding", available(DOC_PAGES, OFF))).toEqual({ previous: null, next: null });
  });
});
