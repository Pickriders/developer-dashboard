import { GET_A_KEY } from "@/components/docs/docs-header";
import { Code } from "@/components/docs/code";
import { A, C, Callout, H2, H3, List, P, Table } from "@/components/docs/prose";
import { guideRequest } from "@/lib/docs/guides";
import { requestTabs } from "@/lib/docs/requests";
import { FeatureNote, WhenAvailable } from "@/components/docs/features";

/** A guide's request as curl, Node.js, Python and PHP, from the data CI checks (lib/docs/guides.ts). */
function Req({ guide, name }: { guide: string; name: string }) {
  return <Code tabs={requestTabs(guideRequest(guide, name))} />;
}

/** Facts here come from the API document's descriptions and backend-api; see each guide's requests in lib/docs/guides.ts. */

export function GoingLiveGuide() {
  return (
    <>
      <P>
        You can build everything in test mode on day one. Real deliveries need live mode, which Pickriders switches on
        for your team after a quick check. Here&apos;s the whole path.
      </P>
      <H2>1. Make your account</H2>
      <P>
        <A href={GET_A_KEY}>Sign up</A> with your work email and phone number. You get a team of your own, with test
        mode ready to use.
      </P>
      <H2>2. Verify your email and phone</H2>
      <P>
        We send each a code. The team owner&apos;s email and phone must both be verified before you can ask to go live.
      </P>
      <H2>3. Ask for live access</H2>
      <P>
        In the dashboard, press <strong>Request live access</strong> and tell us your business name, website, what
        you&apos;ll deliver and roughly how many deliveries a month. A Pickriders admin reads it, usually within a
        working day, and the team owner gets an email with the answer.
      </P>
      <P>You can check where it stands from your code too:</P>
      <Req guide="going-live" name="account" />
      <Table
        head={["live_status", "Means"]}
        rows={[
          [<C key="n">not_requested</C>, "You haven't asked yet."],
          [<C key="p">pending</C>, "We're reviewing it."],
          [<C key="a">approved</C>, "Live keys work. Create one in the dashboard."],
          [<C key="r">rejected</C>, "Not yet: the email says why. Update your details and ask again."],
          [<C key="s">suspended</C>, "Live mode is paused. Test mode still works."],
        ]}
      />
      <H2>4. Switch your keys</H2>
      <P>
        Create a live key (<C>sk_live_</C>), top up your live wallet, add a live webhook endpoint, then work through the{" "}
        <A href="/docs/guides/go-live-checklist">go-live checklist</A>.
      </P>
    </>
  );
}

export function FundingGuide() {
  return (
    <>
      <P>
        Orders are paid from a wallet you top up in advance. Each mode has its own: play money in test, real naira in
        live.
      </P>
      <H2>See your balance</H2>
      <Req guide="funding-the-wallet" name="wallet" />
      <P>
        <C>available</C> is what you can spend now; <C>held</C> is set aside for orders in progress. Amounts are{" "}
        <A href="/docs/money">in kobo</A>.
      </P>
      <H2>Test mode: add play money</H2>
      <P>Test wallets start with play money. Need more? Add it, as often as you like:</P>
      <Req guide="funding-the-wallet" name="test funds" />
      <H2>Live mode: three ways to top up</H2>
      <Table
        head={["Way", "Best for"]}
        rows={[
          [<strong key="c">Card checkout</strong>, "Topping up now, by card. Your code gets a Paystack checkout link."],
          [
            <strong key="b">Bank transfer</strong>,
            "Regular top-ups from your business account to a bank account of your own.",
          ],
          [
            <strong key="a">Auto top-up</strong>,
            "Never running out: a saved card is charged when the balance runs low.",
          ],
        ]}
      />
      <P>A card checkout: send the payer to the link you get back.</P>
      <Req guide="funding-the-wallet" name="checkout" />
      <P>
        Your permanent transfer account is set up once, in the dashboard&apos;s <strong>Wallet</strong> page (it needs
        your BVN). Then read it from your code:
      </P>
      <Req guide="funding-the-wallet" name="bank account" />
      <P>Auto top-up and a low-balance alert email are set in the dashboard too.</P>
      <H2>Every naira in and out</H2>
      <Req guide="funding-the-wallet" name="transactions" />
      <Callout tone="tip" title="Hear about it">
        <p>
          Listen for <A href="/docs/events/wallet-funded">wallet.funded</A> and{" "}
          <A href="/docs/events/wallet-balance_low">wallet.balance_low</A> instead of checking your balance.
        </p>
      </Callout>
    </>
  );
}

export function QuotesGuide() {
  return (
    <>
      <P>
        A quote is the price of a delivery before you book it. It&apos;s held for <strong>15 minutes</strong>, and one
        order can use it.
      </P>
      <H2>Where we deliver</H2>
      <P>Every quote names a service area. List them, with the lowest price in each:</P>
      <Req guide="quotes-and-pricing" name="areas" />
      <H2>Ask for a price</H2>
      <Req guide="quotes-and-pricing" name="quote" />
      <Table
        head={["Field", "What it is"]}
        rows={[
          [
            <C key="r">recommended_price</C>,
            "What a fixed-price order costs you: the delivery fee plus the service charge.",
          ],
          [<C key="b">breakdown</C>, "The delivery fee (the rider's) and the service charge (ours)."],
          [
            <C key="mm">min_price, max_price</C>,
            <>
              The range riders can offer within, for bidding orders. <FeatureNote feature="bidding" />
            </>,
          ],
          [<C key="d">distance_m, duration_s</C>, "The route's length and roughly how long it takes."],
          [<C key="e">expires_at</C>, "When the price stops being held."],
        ]}
      />
      <H2 id="how-prices-are-worked-out">How prices are worked out</H2>
      <P>
        Every price comes from the same formula, whether you quote first or order straight away, in test mode or live.
        The rates in it are set per service area, so the quote is always the number to trust: this section is how
        it&apos;s reached.
      </P>
      <List>
        <li>
          <strong>Distance.</strong> We measure the road distance between stops, along the shortest driving route Google
          Maps suggests. Straight-line distance is only a fallback if that lookup fails.
        </li>
        <li>
          <strong>A per-km rate that follows fuel.</strong> Each area has a base rate per km, set at a base fuel price.
          When the pump price moves, the rate moves with it: rate = base rate × current fuel price ÷ base fuel price.
        </li>
        <li>
          <strong>Long trips taper.</strong> The full rate applies until a trip&apos;s fee reaches the area&apos;s taper
          point (₦3,000 unless the area sets another). Every km after that costs a flat, lower rate (₦180 unless the
          area sets another), so a long delivery doesn&apos;t grow at the full rate.
        </li>
        <li>
          <strong>Rounding.</strong> The fee is rounded to the nearest ₦100.
        </li>
        <li>
          <strong>A minimum.</strong> No trip costs less than the area&apos;s minimum, <C>minimum_price</C> in{" "}
          <C>GET /service-areas</C>.
        </li>
        <li>
          <strong>The service charge.</strong> A flat amount per order, set per area, is added on top. The delivery fee
          is the rider&apos;s; the service charge is ours. Both are in the quote&apos;s <C>breakdown</C>, and{" "}
          <C>recommended_price</C> is their sum.
        </li>
      </List>
      <H3>An example</H3>
      <P>
        Say an area&apos;s rate works out at ₦600 per km at today&apos;s fuel price, with the default taper, a ₦2,000
        minimum and a ₦500 service charge. (These numbers are made up; your quote has the real ones.)
      </P>
      <Table
        head={["Trip", "Delivery fee", "You pay"]}
        rows={[
          ["2 km", "2 × ₦600 = ₦1,200, raised to the ₦2,000 minimum", "₦2,500"],
          [
            "12 km",
            "₦3,000 for the first 5 km (5 × ₦600), then 7 × ₦180 = ₦1,260: ₦4,260, rounded to ₦4,300",
            "₦4,800",
          ],
        ]}
      />
      <H3>Batch and bulk</H3>
      <P>
        A delivery with several stops is priced leg by leg: each stop costs what a trip from the stop before it would,
        minimum included, and the legs add up to the delivery fee. A batch is priced in the order you list its
        drop-offs, so list them in the order you&apos;d drive them. The service charge is added once per order, not per
        stop.
      </P>
      <H3>After you book</H3>
      <List>
        <li>The price is fixed when you order. Fuel or rate changes afterwards don&apos;t touch it.</li>
        <li>
          Moving a stop prices the route again. If it gets longer by more than the area&apos;s allowance (500 m unless
          the area sets another), you pay the difference; a shorter route or a small move costs nothing extra.
        </li>
      </List>
      <H2>Book it</H2>
      <Req guide="quotes-and-pricing" name="order" />
      <P>
        Too late? You&apos;ll get <A href="/docs/errors#quote_expired">quote_expired</A>: ask for a new one. You can
        also skip the quote and send the stops straight to <C>POST /orders</C>; it&apos;s priced on the spot.
      </P>
      <P>Need to see a quote again?</P>
      <Req guide="quotes-and-pricing" name="same quote" />
    </>
  );
}

export function RiderPricingGuide() {
  return (
    <>
      <P>
        Each order says how its rider&apos;s fee is set, in <C>pricing.mode</C> on <C>POST /orders</C>. You choose per
        order; there&apos;s no account setting. Send no <C>pricing</C> and the order is <strong>fixed price</strong>.
      </P>
      <Table
        head={["Mode", "Riders", "Who picks the rider", "No offer in time"]}
        rows={[
          [
            <C key="f">fixed</C>,
            "Accept or decline the quoted price.",
            "The first rider to accept.",
            "Keeps looking for a rider.",
          ],
          [
            <>
              <C>bidding</C> <FeatureNote feature="bidding" />
            </>,
            "Offer an amount inside your range.",
            <>
              You: list the offers or listen for <C>order.offer.created</C>, then accept one.
            </>,
            "Waits for you, or you cancel.",
          ],
          [
            <>
              <C>auto</C>, strategy <C>lowest</C> <FeatureNote feature="bidding" />
            </>,
            "Offer an amount inside your range.",
            <>
              Pickriders: the lowest offer, once <C>after_s</C> is up.
            </>,
            "Goes out at the quoted price, like fixed.",
          ],
          [
            <>
              <C>auto</C>, strategy <C>first</C> <FeatureNote feature="bidding" />
            </>,
            "Offer an amount inside your range.",
            "Pickriders: the first offer inside your range, at once.",
            <>
              After <C>after_s</C>, goes out at the quoted price, like fixed.
            </>,
          ],
        ]}
      />
      <P>Not sure? Use fixed. It&apos;s the fastest way to a rider, and what Pickriders Store uses for food.</P>

      <H2>Fixed price</H2>
      <P>
        The order costs the quote&apos;s <C>recommended_price</C>, and the first rider to accept it takes the order.
        Leaving <C>pricing</C> out does the same; sending it just says so:
      </P>
      <Req guide="rider-pricing" name="fixed" />
      <P>
        A fixed-price order takes no other <C>pricing</C> fields: <C>max_amount</C> or <C>auto_accept</C> with it is a
        400.
      </P>

      <WhenAvailable
        feature="bidding"
        fallback={
          <Callout tone="note" title="Bidding and auto aren't available yet">
            <p>
              An order with <C>pricing.mode</C> <C>bidding</C> or <C>auto</C> is refused with a 400 (
              <A href="/docs/errors#parameter_invalid">parameter_invalid</A>, <C>param</C> <C>pricing.mode</C>). Leave{" "}
              <C>pricing</C> out, or send <C>{'{ "mode": "fixed" }'}</C>, for the quoted price. This guide shows how
              they work once they&apos;re available.
            </p>
          </Callout>
        }
      >
        <H2>Bidding</H2>
        <P>
          Riders offer their own price and you choose. Give the most you&apos;ll pay in all, <C>max_amount</C>:
        </P>
        <Req guide="rider-pricing" name="bidding" />
        <P>
          The <A href="/docs/guides/bidding">Bidding guide</A> shows how to see the offers and accept one.
        </P>

        <H2>Auto</H2>
        <P>
          Riders offer, and Pickriders accepts one for you. <C>auto_accept.strategy</C> says which:
        </P>
        <List>
          <li>
            <strong>
              <C>first</C>
            </strong>
            : the first offer inside your range is accepted at once. The quickest way to a rider when you still want
            riders to name their price.
          </li>
          <li>
            <strong>
              <C>lowest</C>
            </strong>{" "}
            (the default): offers collect for <C>after_s</C> seconds, then the lowest is accepted.
          </li>
        </List>
        <Req guide="rider-pricing" name="auto first" />
        <Req guide="rider-pricing" name="auto lowest" />
        <P>
          <C>auto_accept.after_s</C> is 60 seconds unless you say otherwise, from 15 to 3600. It counts from when riders
          are first rung. With either strategy, an order that has no offer by then goes out at the quoted price, as a
          fixed-price order. You still get <C>order.offer.created</C> for each offer; with <C>first</C>, it&apos;s
          followed at once by <C>order.rider_assigned</C>.
        </P>

        <H2>Your budget: max_amount</H2>
        <List>
          <li>
            Bidding and auto need <C>max_amount</C>: the most you pay in all (the rider&apos;s fee plus the service
            charge), in kobo. Without it you get <em>max_amount is required for bidding and auto</em>.
          </li>
          <li>
            It must be at least the quote&apos;s <C>recommended_price</C>. Riders can still offer less.
          </li>
          <li>
            Your wallet holds <C>max_amount</C> until an offer is accepted. The rest goes back then.
          </li>
          <li>
            <C>min_offer_percentage</C> (optional) stops riders offering less than that share of the quoted delivery
            fee. It defaults to the service area&apos;s floor.
          </li>
        </List>

        <H2>Good to know</H2>
        <List>
          <li>Scheduled orders always take the fixed price: riders are rung while nobody is there to pick an offer.</li>
          <li>
            The older way to ask for auto still works: <C>mode</C> <C>bidding</C> with <C>auto_accept_after_s</C> is
            auto with strategy <C>lowest</C>, and the order reads as <C>auto</C>. With <C>mode</C> <C>auto</C>,{" "}
            <C>auto_accept_after_s</C> is the same wait as <C>auto_accept.after_s</C>: send one or the other, not both.
          </li>
          <li>
            <C>auto_accept</C> is for mode <C>auto</C> only; with <C>bidding</C> it&apos;s a 400.
          </li>
        </List>
      </WhenAvailable>

      <H2>What the order says</H2>
      <P>
        Every order&apos;s <C>pricing</C> says which mode applied and why:
      </P>
      <Table
        head={["Field", "What it is"]}
        rows={[
          [
            <C key="m">mode</C>,
            <>
              <C>fixed</C>, <C>bidding</C> or <C>auto</C>. An auto order that found no offer in time becomes{" "}
              <C>fixed</C>.
            </>,
          ],
          [
            <C key="s">strategy</C>,
            <>
              <C>lowest</C> or <C>first</C> for auto; <C>null</C> otherwise.
            </>,
          ],
          [
            <C key="o">source</C>,
            <>
              <C>order</C>: the pricing you sent. <C>platform</C>: you sent none, so it&apos;s fixed.
            </>,
          ],
          [
            <C key="x">max_amount, min_offer_percentage</C>,
            <>
              Bidding and auto: what you sent (<C>null</C> for fixed).
            </>,
          ],
          [
            <C key="a">auto_accept_after_s</C>,
            <>
              Auto: the wait, in seconds, before auto picks. You set it with <C>auto_accept.after_s</C>; 60 when you
              send none. <C>null</C> otherwise.
            </>,
          ],
        ]}
      />
    </>
  );
}

export function DeliveryTypesGuide() {
  return (
    <>
      <P>One order can visit several places. Pick the shape that fits:</P>
      <Table
        head={["Type", "Stops, in order", "Use it for"]}
        rows={[
          [<C key="s">single</C>, "1 pickup, 1 drop-off", "One parcel to one person."],
          [
            <C key="b">batch</C>,
            "1 pickup, then up to 20 drop-offs",
            "A morning's orders from your shop to many customers.",
          ],
          [
            <C key="u">bulk</C>,
            "Up to 20 pickups, then 1 drop-off",
            "Collecting from several places into one, like restocking.",
          ],
        ]}
      />
      <H2>Who the rider meets</H2>
      <P>
        Every drop-off needs a <C>contact</C>: the person who receives it. So does a batch&apos;s pickup. The pickup of
        a single or bulk delivery may leave it out, for an <strong>errand</strong> where the rider buys or collects from
        a shop with no one to call; say what to get in <C>instructions</C>.
      </P>
      <H2>Single</H2>
      <Req guide="delivery-types" name="single" />
      <H2>Batch</H2>
      <Req guide="delivery-types" name="batch" />
      <P>Each drop-off gets its own confirmation code and tracking link.</P>
      <H2>Bulk, with errand pickups</H2>
      <Req guide="delivery-types" name="bulk" />
      <H2 id="merchant-and-category">Who riders see: merchant and category</H2>
      <P>
        Riders see who an order is from before they accept it. Without anything extra, that&apos;s your account&apos;s
        company name and logo. If you deliver for other businesses, like a food marketplace, name each one on its pickup
        with <C>merchant</C>, and say what the order is with <C>category</C>:
      </P>
      <Req guide="delivery-types" name="merchant" />
      <Table
        head={["Field", "What it is"]}
        rows={[
          [
            <C key="n">merchant.name</C>,
            "Required in a merchant: the business, 1 to 80 characters. Riders read it as who the order is from.",
          ],
          [
            <C key="b">merchant.branch</C>,
            "Optional, up to 80 characters: which of its places, like Lekki Phase 1. Empty reads as none.",
          ],
          [
            <C key="l">merchant.logo_url</C>,
            "Optional: an https link, at most 2,048 characters, to a PNG, JPEG, WebP or GIF of up to 1 MB.",
          ],
          [
            <C key="c">category</C>,
            <>
              On the order: <C>food</C>, <C>grocery</C>, <C>pharmacy</C>, <C>parcel</C>, <C>documents</C>,{" "}
              <C>laundry</C> or <C>other</C>. <C>parcel</C> unless you send another. Riders see it as &ldquo;New Food
              order from Mama Put Kitchen&rdquo;.
            </>,
          ],
        ]}
      />
      <List>
        <li>
          <C>merchant</C> goes on pickups only. On a drop-off it&apos;s a 400 naming the stop, like{" "}
          <C>stops.1.merchant</C>:{" "}
          <em>A merchant only goes on a pickup stop. Move it to the pickup (stops.0), or leave it out.</em>
        </li>
        <li>
          Pickriders copies the logo once, when the order is made (not when you quote), and riders only ever load our
          copy, never your server. A link we can&apos;t fetch, or that isn&apos;t one of those images, fails the order:
          a 400 on <C>stops.0.merchant.logo_url</C> saying why, or on <C>quote_id</C> when the order is made from a
          quote. Never send an embedded <C>data:</C> image.
        </li>
        <li>
          Each pickup&apos;s <C>merchant</C> comes back on the order: what you sent, with <C>logo_url</C> pointing at
          our copy, or your account&apos;s name and logo. It&apos;s <C>null</C> on drop-offs. The tracking page says
          &ldquo;Your order from Mama Put Kitchen&rdquo;.
        </li>
        <li>
          The pickup&apos;s <C>contact</C> is still who the rider calls: the merchant is who they collect for.
        </li>
      </List>
    </>
  );
}

export function SchedulingGuide() {
  return (
    <>
      <P>
        Book now, deliver later. A scheduled order holds its price in your wallet and rings riders at the time you
        choose, between <strong>1 hour</strong> and <strong>30 days</strong> ahead.
      </P>
      <H2>Schedule it</H2>
      <P>
        Add <C>scheduled_for</C> when you ask for the price (or create the order straight from stops):
      </P>
      <Req guide="scheduling" name="quote" />
      <Req guide="scheduling" name="order" />
      <P>
        The order&apos;s status is <C>scheduled</C> until its time comes, then <C>searching</C>.
      </P>
      <H2>Move it</H2>
      <P>Plans change. Move it to another time; the price and what&apos;s held stay the same:</P>
      <Req guide="scheduling" name="moved" />
      <Callout tone="note">
        <p>
          You can also schedule an order that&apos;s still looking for a rider. Once a rider has it, it can&apos;t move:{" "}
          <A href="/docs/errors#order_not_reschedulable">order_not_reschedulable</A>.
        </p>
      </Callout>
    </>
  );
}

export function BiddingGuide() {
  return (
    <>
      <P>
        Usually the first rider to accept the quoted price takes the order. With <strong>bidding</strong>, riders offer
        their own price instead, and you choose.
      </P>
      <H2>Ask for offers</H2>
      <Req guide="bidding" name="order" />
      <Table
        head={["pricing field", "What it does"]}
        rows={[
          [
            <C key="m">mode</C>,
            <>
              bidding. (fixed is the default; auto picks an offer for you. See{" "}
              <A href="/docs/guides/rider-pricing">Choosing how riders are priced</A>.)
            </>,
          ],
          [
            <C key="x">max_amount</C>,
            "Required for bidding: the most you'll pay in all, in kobo. Your wallet holds it until you accept an offer.",
          ],
          [<C key="p">min_offer_percentage</C>, "Riders can't offer less than this share of the quoted delivery fee."],
          [
            <C key="a">auto_accept_after_s</C>,
            <>
              The older way to ask for <C>auto</C> with strategy <C>lowest</C>: after this many seconds the lowest offer
              is accepted for you. Leave it out to choose yourself.
            </>,
          ],
        ]}
      />
      <H2>See the offers</H2>
      <P>
        Listen for <A href="/docs/events/order-offer-created">order.offer.created</A>, or list them:
      </P>
      <Req guide="bidding" name="offers" />
      <P>
        Each offer says what you&apos;d pay (<C>amount</C>), the rider, and roughly how far away they are.
      </P>
      <H2>Pick one</H2>
      <Req guide="bidding" name="accepted" />
      <P>
        The others are declined, the difference between your hold and the price goes back, and the rider is on the way.
      </P>
    </>
  );
}

export function TrackingGuide() {
  return (
    <>
      <P>Know where every delivery is, show your customer, and keep proof it arrived.</P>
      <H2>Where&apos;s the rider?</H2>
      <Req guide="tracking-and-proof" name="tracking" />
      <P>
        You get the rider&apos;s position, when they&apos;ll reach each stop, and a <C>tracking_url</C>: a page anyone
        can open, no key needed. Each drop-off also has its own tracking link that shows only that stop, safe to text to
        the person receiving it.
      </P>
      <H2>The confirmation code</H2>
      <P>
        Every drop-off has a <C>confirmation_code</C>. Share it with the person receiving the parcel; they tell it to
        the rider on handover. It proves the right person got it.
      </P>
      <H2>Proof of delivery</H2>
      <P>Once a stop is done, it carries its proof:</P>
      <Req guide="tracking-and-proof" name="proof" />
      <Table
        head={["stops[].proof field", "What it is"]}
        rows={[
          [<C key="m">method</C>, <>confirmation_code (the recipient gave the code) or rider_confirmed (a pickup).</>],
          [<C key="r">recipient_name</C>, "Who handed over or received it."],
          [<C key="c">completed_at</C>, "When."],
          [<C key="l">location</C>, "Where the rider was."],
        ]}
      />
      <Callout tone="tip" title="Try it in test mode">
        <p>Move a test order along and watch it change:</p>
      </Callout>
      <Req guide="tracking-and-proof" name="delivered" />
    </>
  );
}

export function CancellationsGuide() {
  return (
    <>
      <P>Cancel any order that isn&apos;t delivered yet. What it costs depends on how far it got.</P>
      <Req guide="cancellations" name="cancelled" />
      <Table
        head={["When you cancel", "What happens to the money"]}
        rows={[
          ["Before a rider has it", "Everything held goes back to your wallet."],
          [
            "Once a rider is on the way",
            "The service charge and the rider's share for the trip so far are charged; the rest goes back.",
          ],
        ]}
      />
      <P>
        The order&apos;s <C>cancellation</C> says who cancelled it, why, and exactly what was <C>charged_amount</C> and{" "}
        <C>refunded_amount</C>. You also get <A href="/docs/events/order-cancelled">order.cancelled</A>.
      </P>
      <H2>When we can&apos;t deliver</H2>
      <P>
        If no rider takes the order, or a delivery can&apos;t be finished, Pickriders cancels it: its status is{" "}
        <C>failed</C>, everything held is refunded, and you get <A href="/docs/events/order-failed">order.failed</A>.
      </P>
      <Callout tone="tip" title="Rehearse it">
        <p>
          In test mode, create an order with <C>{'"test_options": { "scenario": "no_riders" }'}</C> and advance it to
          see a failed order from start to end.
        </p>
      </Callout>
    </>
  );
}

const CHECKLIST: [string, React.ReactNode][] = [
  [
    "Live access is approved",
    <>
      Your account&apos;s <C>live_status</C> is approved. <A href="/docs/guides/going-live">How</A>
    </>,
  ],
  [
    "Your live key is on your server only",
    <>
      Read from an environment variable, never in your website or app. <A href="/docs/authentication">Why</A>
    </>,
  ],
  [
    "Your live wallet has money",
    <>
      And a low-balance alert or auto top-up, so orders never fail with insufficient_funds.{" "}
      <A href="/docs/guides/funding-the-wallet">Funding</A>
    </>,
  ],
  [
    "A live webhook endpoint",
    <>
      Live and test endpoints are separate. Check every signature. <A href="/docs/webhooks">Webhooks</A>
    </>,
  ],
  [
    "You handle events twice, or out of order",
    <>Skip an event id you&apos;ve seen; check the order&apos;s status when order matters.</>,
  ],
  [
    "Retries use an Idempotency-Key",
    <>
      So a timeout never creates two orders. <A href="/docs/idempotency">Retrying safely</A>
    </>,
  ],
  [
    "You handle every error",
    <>
      Match on code, show the message, log request_id. <A href="/docs/errors">Errors</A>
    </>,
  ],
  [
    "You back off at the rate limit",
    <>
      Wait for Retry-After on a 429. <A href="/docs/rate-limits">Rate limits</A>
    </>,
  ],
  [
    "You read amounts in kobo",
    <>
      Divide by 100 to show them. <A href="/docs/money">Money</A>
    </>,
  ],
  ["Your team is set", <>Teammates have the right roles, and the owner&apos;s email gets our notices.</>],
];

export function GoLiveChecklist() {
  return (
    <>
      <P>Before your first real delivery, tick these off. Each one links to how.</P>
      <ol className="my-6 space-y-3">
        {CHECKLIST.map(([title, detail], i) => (
          <li key={title} className="flex gap-3 rounded-xl border border-line bg-surface p-4">
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-subtle text-sm font-extrabold text-brand-fg">
              {i + 1}
            </span>
            <span className="min-w-0">
              <span className="block font-bold text-fg-heading">{title}</span>
              <span className="mt-0.5 block text-[0.98rem] leading-7 text-fg-muted">{detail}</span>
            </span>
          </li>
        ))}
      </ol>
      <List>
        <li>Then: create one small live order to yourself, and watch it all the way to delivered.</li>
      </List>
    </>
  );
}
