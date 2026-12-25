import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { RiderPricingGuide } from "@/app/docs/_content/guides";

import { FeaturesProvider } from "./features";

jest.mock("next/link", () => ({
  __esModule: true,
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

const render = (bidding: boolean) =>
  renderToStaticMarkup(
    <FeaturesProvider features={{ bidding }}>
      <RiderPricingGuide />
    </FeaturesProvider>,
  );

describe("Choosing how riders are priced follows the bidding flag", () => {
  it("off: fixed only, bidding and auto marked and their sections replaced by a note", () => {
    const html = render(false);
    expect(html).toContain("Fixed price");
    expect(html.match(/Not available yet/g)).toHaveLength(3);
    expect(html).toContain("Bidding and auto aren&#x27;t available yet");
    expect(html).not.toContain("Your budget: max_amount");
    expect(html).not.toMatch(/<h2 id="(bidding|auto)"/);
    expect(html).not.toContain("&quot;auto_accept&quot;");
  });

  it("on: every mode, with its example, and no notes", () => {
    const html = render(true);
    expect(html).not.toContain("Not available yet");
    expect(html).not.toContain("aren&#x27;t available yet");
    expect(html).toContain("Your budget: max_amount");
    expect(html).toMatch(/<h2 id="bidding"/);
    expect(html).toMatch(/<h2 id="auto"/);
    expect(html).toContain("&quot;auto_accept&quot;");
    expect(html).toContain("max_amount is required for bidding and auto");
  });
});
