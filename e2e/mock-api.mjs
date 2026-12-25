// A stand-in for backend-api's dashboard routes, for Playwright and for looking at the dashboard
// without a database. It mirrors the real contract (routes, error body, codes, cooldown, team
// scoping by X-Team-Id, permissions by role); backend-api's own integration specs are what prove
// the real thing. Not shipped.
//
//   node e2e/mock-api.mjs                          # http://127.0.0.1:4010
//   GET  /__test/code?to=<address>                 # the last code sent there
//   POST /__test/reset                             # forget everything
//   POST /__test/team?email=&liveStatus=&reason=   # set the live status of that person's own team
//   POST /__test/order?email=                      # a test order arrives for that person's own team
//   POST /__test/join?email=&name=&role=           # add them to a new team, owned by someone unverified
//   POST /__test/member?owner=&email=&name=&role=  # a new person in the owner's own team
//   POST /__test/event?email=&type=                # a test-mode event for their own team, delivered for real
//   POST /__test/requests?email=&n=                # n test-mode API requests in their own team's request log
//   POST /__test/fail?route=GET%20/orders           # that route answers 500 until the next reset
//   POST /__test/history?email=&days=              # a few test orders a day for that many days back (usage)
//   POST /__test/setup?email=&failing=             # every setup step done (failing=1: the webhook endpoint fails)
//   POST /__test/incident?title=&impact=&components=&message=   # open a status-page incident; ?resolve=<id> resolves it
//
// Webhook deliveries are real HTTP POSTs to the endpoint URL, signed like backend-api's
// (Pickriders-Signature: t=<unix>,v1=<hmac-sha256 of "t.body">), so Playwright can run a receiver.
import { createServer } from "node:http";
import { createHmac, randomBytes, randomInt, randomUUID } from "node:crypto";

const PORT = Number(process.env.MOCK_API_PORT ?? 4010);
const PUBLIC = "/developer/api/v1";
const D = "/developer/api/v1/dashboard";
const RESEND_S = 60;
const TTL_S = 300;

/** GET /status as backend-api works it out: incidents set each part's state and the 90-day bars. */
function statusOf(all) {
  const STATE = { minor: "degraded_performance", major: "partial_outage", critical: "major_outage" };
  const ORDER = ["operational", "degraded_performance", "partial_outage", "major_outage"];
  const worse = (a, b) => (ORDER.indexOf(b) > ORDER.indexOf(a) ? b : a);
  const day = (d) => new Date(d.getTime() + 36e5).toISOString().slice(0, 10);
  const open = all.filter((i) => !i.resolved_at);
  const components = [
    ["api", "API"],
    ["webhooks", "Webhooks"],
    ["dashboard", "Dashboard"],
  ].map(([id, name]) => {
    const mine = all.filter((i) => i.components.includes(id));
    const history = Array.from({ length: 90 }, (_, n) => {
      const date = day(new Date(Date.now() - (89 - n) * 864e5));
      const status = mine
        .filter((i) => day(new Date(i.started_at)) <= date && (!i.resolved_at || day(new Date(i.resolved_at)) >= date))
        .reduce((acc, i) => worse(acc, STATE[i.impact]), "operational");
      return { date, status };
    });
    const status = open
      .filter((i) => i.components.includes(id))
      .reduce((acc, i) => worse(acc, STATE[i.impact]), "operational");
    return { id, name, status, history };
  });
  return {
    object: "status",
    status: components.reduce((acc, c) => worse(acc, c.status), "operational"),
    components,
    incidents: open,
    recent_incidents: all.filter((i) => i.resolved_at),
    updated_at: new Date().toISOString(),
  };
}

/** Addresses for the orders /__test/history makes. */
const HISTORY_PLACES = [
  ["1 Admiralty Way, Lekki", "12 Bourdillon Rd, Ikoyi"],
  ["Computer Village, Ikeja", "45 Adeola Odeku St, Victoria Island"],
  ["Yaba Market, Yaba", "7 Allen Avenue, Ikeja"],
  ["Ikota Shopping Complex, Lekki", "22 Awolowo Rd, Ikoyi"],
];

let users, codes, invitations, teams;
/** Incidents on the status page (GET /status), set with /__test/incident. */
let incidents = [];
function reset() {
  users = new Map(); // email -> user
  teams = new Map(); // id -> team
  codes = new Map(); // userId -> { target, code, sentAt, attempts }
  invitations = new Map([
    [
      "inv_open_0000000000000000001",
      {
        teamName: "Acme Logistics",
        email: "bo@acme.test",
        role: "TEAM_DEVELOPER",
        invitedByName: "Ada Obi",
        status: "open",
      },
    ],
    [
      "inv_used_0000000000000000001",
      {
        teamName: "Acme Logistics",
        email: "bo@acme.test",
        role: "TEAM_DEVELOPER",
        invitedByName: "Ada Obi",
        status: "used",
      },
    ],
  ]);
  const ada = makeUser({
    firstname: "Ada",
    lastname: "Obi",
    email: "ada@acme.test",
    phone: "2348031234567",
    password: "correct-horse-1",
  });
  ada.emailVerified = true;
  ada.phoneVerified = true;
  // Someone who uses the Pickriders app but isn't a developer yet: signing in offers to link.
  const chioma = makeUser({
    firstname: "Chioma",
    lastname: "Eze",
    email: "chioma@acme.test",
    phone: "2348035551212",
    password: "customer-pass-1",
    developer: false,
  });
  chioma.phoneVerified = true;
}
const lastSent = new Map(); // address -> code
const failing = new Set(); // "GET /orders": routes that answer 500 (the error states)

const newId = () => randomUUID().replace(/-/g, "").slice(0, 24);

function makeUser({ firstname, lastname, email, phone, password, developer = true }) {
  const user = {
    id: newId(),
    firstname,
    lastname,
    email,
    phone,
    password,
    emailVerified: false,
    phoneVerified: false,
    pendingEmail: null,
    pendingPhone: null,
    memberships: [], // { teamId, role }
    developer,
    createdAt: "2024-03-12T09:00:00.000Z",
  };
  users.set(email, user);
  if (!developer) return user;
  const own = makeTeam(`${firstname}'s team`, user);
  user.memberships.push({ teamId: own.id, role: "TEAM_OWNER" });
  return user;
}

/** A developer team: its account (profile and live access) and what it has built in test mode. */
function makeTeam(name, owner) {
  const t = {
    id: newId(),
    name,
    handle: name.toLowerCase().replace(/\W+/g, "-"),
    owner,
    profile: {
      companyName: null,
      website: null,
      supportEmail: null,
      supportPhone: null,
      useCase: null,
      expectedMonthlyVolume: null,
    },
    liveStatus: "NOT_REQUESTED",
    liveRequestedAt: null,
    liveReviewedAt: null,
    liveRejectionReason: null,
    liveSuspensionReason: null,
    testOrders: 0,
    keys: [],
    endpoints: [],
    logs: [],
    orders: [],
    quotes: [],
    wallets: {
      test: { available: 100_000_000, held: 0, transactions: [] },
      live: { available: 0, held: 0, transactions: [] },
    },
    fundingAccount: null,
    autoTopUp: {
      enabled: false,
      threshold: null,
      amount: null,
      card: null,
      last_charge_at: null,
      consecutive_failures: 0,
      last_failure_reason: null,
      disabled_reason: null,
    },
    lowBalance: null,
    invitations: [],
    notificationEmails: [],
    allowedIps: [],
  };
  teams.set(t.id, t);
  record(t, false, "credit", "test_funding", 100_000_000, "Opening play money");
  return t;
}

/** What each role may do, as backend-api's team-access matrix says. */
const ALL = [
  "team.read",
  "team.manage",
  "team.transfer",
  "live.request",
  "keys.read",
  "keys.write",
  "webhooks.read",
  "webhooks.write",
  "orders.read",
  "orders.write",
  "wallet.read",
  "wallet.fund",
  "billing.read",
  "logs.read",
];
const READS = ALL.filter((p) => p.endsWith(".read"));
const DEVELOPER = [...READS, "keys.write", "webhooks.write", "orders.write"];
/** Every role reads everything; writes as backend-api's team-permissions.ts grants them. */
const PERMISSIONS = {
  TEAM_OWNER: ALL,
  TEAM_ADMIN: ALL.filter((p) => p !== "team.transfer"),
  TEAM_DEVELOPER: DEVELOPER,
  TEAM_MEMBER: DEVELOPER,
  TEAM_FINANCE: [...READS, "wallet.fund"],
  TEAM_VIEWER: READS,
};
const canRequestLive = (t) => t.owner.emailVerified && t.owner.phoneVerified;

const summary = ({ teamId, role }) => {
  const t = teams.get(teamId);
  return {
    id: t.id,
    name: t.name,
    handle: t.handle,
    role,
    isOwner: role === "TEAM_OWNER",
    canRequestLive: canRequestLive(t),
    liveStatus: t.liveStatus,
    permissions: PERMISSIONS[role] ?? [],
  };
};
const describe = (u) => ({
  user: {
    id: u.id,
    firstname: u.firstname,
    lastname: u.lastname,
    email: u.email,
    phone: u.phone,
    emailVerified: u.emailVerified,
    phoneVerified: u.phoneVerified,
    pendingEmail: u.pendingEmail,
    pendingPhone: u.pendingPhone,
  },
  teams: u.memberships.map(summary),
});
const session = (u) => ({ accessToken: `tok_${u.id}`, expiresIn: 3600, ...describe(u) });
const byToken = (req) => [...users.values()].find((u) => req.headers.authorization === `Bearer tok_${u.id}`);
const nationalPhone = (p) => {
  let d = String(p ?? "").replace(/\D/g, "");
  if (d.startsWith("234")) d = d.slice(3);
  if (d.startsWith("0")) d = d.slice(1);
  return /^[789]\d{9}$/.test(d) ? `234${d}` : null;
};

/** The account behind an email or phone and password (sign-in and the link preview). */
const authenticate = (body) => {
  const user = body.email
    ? users.get(String(body.email).trim().toLowerCase())
    : [...users.values()].find((u) => u.phone === nationalPhone(body.phone));
  if (!user || user.password !== body.password)
    throw new ApiError(
      401,
      "invalid_credentials",
      body.email ? "Incorrect email or password." : "Incorrect phone number or password.",
    );
  return user;
};
const linkTokens = new Map(); // token -> user id

class ApiError extends Error {
  constructor(status, code, message, param = null) {
    super(message);
    Object.assign(this, { status, code, param });
  }
}
const typeFor = (s) =>
  ({ 401: "authentication_error", 403: "permission_error", 404: "not_found_error", 429: "rate_limit_error" })[s] ??
  (s >= 500 ? "api_error" : "invalid_request_error");

function issue(user, purpose, address, { quiet = false } = {}) {
  const current = codes.get(user.id);
  const now = Date.now();
  if (current && current.target.startsWith(`${purpose}:`) && now - current.sentAt < RESEND_S * 1000) {
    if (quiet) return null;
    const wait = Math.ceil((current.sentAt + RESEND_S * 1000 - now) / 1000);
    throw new ApiError(
      429,
      "code_recently_sent",
      `We just sent a code. Wait ${wait} seconds before asking for another.`,
    );
  }
  const code = String(randomInt(10000)).padStart(4, "0");
  codes.set(user.id, { target: `${purpose}:${address}`, code, sentAt: now, attempts: 0 });
  lastSent.set(address, code);
  return { expiresIn: TTL_S, resendAfter: RESEND_S };
}
function consume(user, target, code) {
  const current = codes.get(user.id);
  if (!current || current.target !== target)
    throw new ApiError(400, "code_invalid", "This code is no longer valid. Ask for a new one.", "code");
  if (current.attempts >= 5)
    throw new ApiError(429, "too_many_attempts", "Too many wrong codes. Ask for a new one.", "code");
  current.attempts++;
  if (current.code !== String(code).trim()) {
    const left = 5 - current.attempts;
    throw new ApiError(
      400,
      "code_incorrect",
      left > 0
        ? `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.`
        : "That code isn't right. Ask for a new one.",
      "code",
    );
  }
  codes.delete(user.id);
}
const requireUser = (req) => {
  const user = byToken(req);
  if (!user) throw new ApiError(401, "authentication_required", "Sign in again.");
  return user;
};

/** The X-Team-Id team, if the signed-in user is in it and their role allows `permission`. */
const requireTeam = (req, permission) => {
  const user = requireUser(req);
  const membership = user.memberships.find((m) => m.teamId === req.headers["x-team-id"]);
  if (!membership) throw new ApiError(404, "team_not_found", "No team with that id.");
  if (permission && !PERMISSIONS[membership.role]?.includes(permission))
    throw new ApiError(403, "forbidden", "Your role in this team can't do that.");
  return { user, team: teams.get(membership.teamId), role: membership.role };
};

const accountOf = (t) => ({
  id: t.id,
  name: t.name,
  ...t.profile,
  notificationEmails: t.notificationEmails,
  emailVerified: t.owner.emailVerified,
  phoneVerified: t.owner.phoneVerified,
  canRequestLive: canRequestLive(t),
  liveStatus: t.liveStatus,
  liveRequestedAt: t.liveRequestedAt,
  liveReviewedAt: t.liveReviewedAt,
  liveRejectionReason: t.liveRejectionReason,
  liveSuspensionReason: t.liveSuspensionReason,
});

const routes = {
  "POST /auth/signup": (req, body) => {
    const email = String(body.email ?? "")
      .trim()
      .toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new ApiError(400, "parameter_invalid", "email must be an email", "email");
    if (users.has(email))
      throw new ApiError(
        409,
        "email_taken",
        "You already have a Pickriders account with this email. Sign in with it instead: you don't need a new account.",
        "email",
      );
    const phone = nationalPhone(body.phone);
    if (!phone) throw new ApiError(400, "invalid_phone", `${body.phone} isn't a valid NG phone number.`, "phone");
    if ([...users.values()].some((u) => u.phone === phone))
      throw new ApiError(
        409,
        "phone_taken",
        "You already have a Pickriders account with this phone number. Sign in with it instead: you don't need a new account.",
        "phone",
      );
    const user = makeUser({ ...body, email, phone });
    if (body.invitationToken && invitations.get(body.invitationToken)?.status === "open") {
      const inv = invitations.get(body.invitationToken);
      inv.status = "used";
      user.emailVerified = true;
      // Joining through an invitation replaces the team of one a plain sign-up gets.
      teams.delete(user.memberships[0].teamId);
      const ada = users.get("ada@acme.test");
      const joined = [...teams.values()].find((t) => t.name === inv.teamName) ?? makeTeam(inv.teamName, ada);
      user.memberships = [{ teamId: joined.id, role: inv.role }];
      return [201, session(user)];
    }
    issue(user, "verify_email", email);
    return [201, session(user)];
  },
  "POST /auth/login": (req, body) => {
    const user = authenticate(body);
    if (!user.developer)
      throw new ApiError(
        403,
        "not_a_developer",
        "This Pickriders account isn't set up for developers yet. Link it to the developer dashboard to continue.",
      );
    return [200, session(user)];
  },
  "POST /auth/link/preview": (req, body) => {
    const user = authenticate(body);
    if (user.developer) throw new ApiError(409, "already_developer", "This account already has developer access.");
    const linkToken = `lnk_${newId()}`;
    linkTokens.set(linkToken, user.id);
    return [
      200,
      {
        linkToken,
        expiresIn: 900,
        account: {
          firstname: user.firstname,
          lastname: user.lastname,
          email: user.email,
          phone: user.phone,
          emailVerified: user.emailVerified,
          phoneVerified: user.phoneVerified,
          memberSince: user.createdAt,
          uses: ["CUSTOMER"],
        },
        suggestedTeamName: `${user.firstname}'s team`,
      },
    ];
  },
  "POST /auth/link": (req, body) => {
    const id = linkTokens.get(body.linkToken);
    const user = [...users.values()].find((u) => u.id === id);
    if (!user) throw new ApiError(401, "link_expired", "This step timed out. Sign in again to link your account.");
    if (!user.developer) {
      user.developer = true;
      const own = makeTeam(body.teamName?.trim() || `${user.firstname}'s team`, user);
      user.memberships.push({ teamId: own.id, role: "TEAM_OWNER" });
      if (!user.emailVerified) issue(user, "verify_email", user.email);
    }
    return [200, session(user)];
  },
  "GET /auth/me": (req) => [200, describe(requireUser(req))],
  "POST /auth/verification/email/send": (req, body) => {
    const user = requireUser(req);
    if (user.emailVerified) throw new ApiError(400, "email_already_verified", "Your email is already verified.");
    const email = body.email?.trim().toLowerCase() || user.email;
    if (email !== user.email && users.has(email))
      throw new ApiError(409, "email_taken", "An account already uses this email.", "email");
    const sent = issue(user, "verify_email", email);
    if (email !== user.email) {
      users.delete(user.email);
      user.email = email;
      users.set(email, user);
    }
    return [200, { sentTo: email, ...sent }];
  },
  "POST /auth/verification/email": (req, body) => {
    const user = requireUser(req);
    consume(user, `verify_email:${user.email}`, body.code);
    user.emailVerified = true;
    return [200, describe(user)];
  },
  "POST /auth/verification/phone/send": (req, body) => {
    const user = requireUser(req);
    if (user.phoneVerified) throw new ApiError(400, "phone_already_verified", "Your phone number is already verified.");
    const phone = body.phone ? nationalPhone(body.phone) : user.phone;
    if (!phone) throw new ApiError(400, "invalid_phone", `${body.phone} isn't a valid NG phone number.`, "phone");
    const sent = issue(user, "verify_phone", phone);
    user.phone = phone;
    return [200, { sentTo: phone, ...sent }];
  },
  "POST /auth/verification/phone": (req, body) => {
    const user = requireUser(req);
    consume(user, `verify_phone:${user.phone}`, body.code);
    user.phoneVerified = true;
    return [200, describe(user)];
  },
  "PATCH /auth/profile": (req, body) => {
    const user = requireUser(req);
    for (const field of ["firstname", "lastname"]) {
      if (field in body && !String(body[field]).trim())
        throw new ApiError(400, "parameter_invalid", "Enter your name.", field);
      if (field in body) user[field] = String(body[field]).trim();
    }
    return [200, describe(user)];
  },
  "POST /auth/email/change": (req, body) => {
    const user = requireUser(req);
    const email = String(body.email ?? "")
      .trim()
      .toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new ApiError(400, "parameter_invalid", "Enter a valid email.", "email");
    if (email === user.email) throw new ApiError(400, "email_unchanged", "That's already your email.", "email");
    if (users.has(email) || [...users.values()].some((u) => u.pendingEmail === email))
      throw new ApiError(409, "email_taken", "An account already uses this email.", "email");
    if (!user.emailVerified) {
      const sent = issue(user, "verify_email", email);
      users.delete(user.email);
      user.email = email;
      users.set(email, user);
      return [200, { sentTo: email, ...sent }];
    }
    const sent = issue(user, "change_email", email);
    user.pendingEmail = email;
    return [200, { sentTo: email, ...sent }];
  },
  "POST /auth/email/change/verify": (req, body) => {
    const user = requireUser(req);
    if (!user.pendingEmail) throw new ApiError(400, "no_change_pending", "There's no new email waiting for a code.");
    consume(user, `change_email:${user.pendingEmail}`, body.code);
    users.delete(user.email);
    user.email = user.pendingEmail;
    user.pendingEmail = null;
    users.set(user.email, user);
    return [200, describe(user)];
  },
  "DELETE /auth/email/change": (req) => {
    const user = requireUser(req);
    user.pendingEmail = null;
    codes.delete(user.id);
    return [200, describe(user)];
  },
  "POST /auth/phone/change": (req, body) => {
    const user = requireUser(req);
    const phone = nationalPhone(body.phone);
    if (!phone) throw new ApiError(400, "invalid_phone", `${body.phone} isn't a valid NG phone number.`, "phone");
    if (phone === user.phone) throw new ApiError(400, "phone_unchanged", "That's already your phone number.", "phone");
    if ([...users.values()].some((u) => u.phone === phone || u.pendingPhone === phone))
      throw new ApiError(409, "phone_taken", "An account already uses this phone number.", "phone");
    if (!user.phoneVerified) {
      const sent = issue(user, "verify_phone", phone);
      user.phone = phone;
      return [200, { sentTo: phone, ...sent }];
    }
    const sent = issue(user, "change_phone", phone);
    user.pendingPhone = phone;
    return [200, { sentTo: phone, ...sent }];
  },
  "POST /auth/phone/change/verify": (req, body) => {
    const user = requireUser(req);
    if (!user.pendingPhone)
      throw new ApiError(400, "no_change_pending", "There's no new phone number waiting for a code.");
    consume(user, `change_phone:${user.pendingPhone}`, body.code);
    user.phone = user.pendingPhone;
    user.pendingPhone = null;
    return [200, describe(user)];
  },
  "DELETE /auth/phone/change": (req) => {
    const user = requireUser(req);
    user.pendingPhone = null;
    codes.delete(user.id);
    return [200, describe(user)];
  },
  "GET /ip-allowlist": (req) => [200, { allowedIps: requireTeam(req, "keys.read").team.allowedIps }],
  "PUT /ip-allowlist": (req, body) => {
    const { team: t } = requireTeam(req, "keys.write");
    const out = [];
    for (const raw of body.allowedIps ?? []) {
      const entry = String(raw).trim();
      const ok = /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/.test(entry) || /^[\da-f:]+:[\da-f:]*(\/\d{1,3})?$/i.test(entry);
      if (!ok)
        throw new ApiError(
          400,
          "invalid_ip",
          `"${entry}" isn't an IP address or CIDR range (e.g. 203.0.113.9 or 203.0.113.0/24).`,
          "allowedIps",
        );
      if (!out.includes(entry)) out.push(entry);
    }
    t.allowedIps = out;
    return [200, { allowedIps: out }];
  },
  "GET /usage": (req, body, params, url) => {
    const { team: t } = requireTeam(req, "team.read");
    const live = url.searchParams.get("livemode") === "true";
    const period = url.searchParams.get("period") ?? "30d";
    const days = { "7d": 7, "30d": 30, "90d": 90 }[period];
    if (!days) throw new ApiError(400, "parameter_invalid", "period must be one of 7d, 30d, 90d", "period");
    const now = new Date();
    const lagos = (d) => new Date(d.getTime() + 36e5).toISOString().slice(0, 10);
    const first = new Date(`${lagos(new Date(now.getTime() - (days - 1) * 864e5))}T00:00:00.000Z`);
    const from = new Date(first.getTime() - 36e5);
    const inPeriod = (x) => x.livemode === live && new Date(x.created ?? x.createdAt ?? 0) >= from;
    const orders = t.orders.filter(inPeriod);
    const per = new Map();
    const done = { delivered: 0, failed: 0, cancelled: 0 };
    for (const o of orders) {
      const day = lagos(new Date(o.created));
      const row = per.get(day) ?? { created: 0, delivered: 0 };
      row.created++;
      if (o.status === "delivered") (row.delivered++, done.delivered++);
      if (o.status === "cancelled") done.cancelled++;
      if (o.status === "failed") done.failed++;
      per.set(day, row);
    }
    const spend = t.wallets[live ? "live" : "test"].transactions
      .filter((x) => inPeriod(x) && ["order_hold", "order_refund"].includes(x.purpose))
      .reduce((n, x) => n + (x.type === "debit" ? x.amount : -x.amount), 0);
    const logs = t.logs.filter(inPeriod);
    const errors = logs.filter((l) => l.status >= 400).length;
    const deliveries = t.endpoints
      .filter((e) => e.livemode === live)
      .flatMap((e) => e.deliveries)
      .filter((d) => d.event_type !== "ping" && new Date(d.created) >= from);
    const ok = deliveries.filter((d) => d.status === "succeeded").length;
    const bad = deliveries.filter((d) => d.status === "failed").length;
    const rate = (a, b) => (b ? Math.round((a / b) * 1e4) / 1e4 : null);
    return [
      200,
      {
        period,
        from: from.toISOString(),
        to: now.toISOString(),
        livemode: live,
        orders: {
          created: orders.length,
          ...done,
          success_rate: rate(done.delivered, done.delivered + done.failed),
          per_day: Array.from({ length: days }, (_, i) => {
            const date = new Date(first.getTime() + i * 864e5).toISOString().slice(0, 10);
            return { date, ...(per.get(date) ?? { created: 0, delivered: 0 }) };
          }),
        },
        spend: { amount: Math.max(0, spend), currency: "NGN" },
        api: {
          requests: logs.length,
          errors,
          server_errors: logs.filter((l) => l.status >= 500).length,
          error_rate: rate(errors, logs.length),
        },
        webhooks: { deliveries: deliveries.length, succeeded: ok, failed: bad, success_rate: rate(ok, bad + ok) },
      },
    ];
  },
  "GET /overview": (req, body, params, url) => {
    // The home page's numbers, counted from the mock's own state the way backend-api does.
    const { team: t } = requireTeam(req, "team.read");
    const live = url.searchParams.get("livemode") === "true";
    const now = new Date();
    const H = 36e5;
    const D = 24 * H;
    const lagos = (d) => new Date(d.getTime() + H).toISOString().slice(0, 10);
    const midnight = (back) =>
      new Date(new Date(`${lagos(new Date(now.getTime() - back * D))}T00:00:00.000Z`).getTime() - H);
    const rate = (a, b) => (b ? Math.round((a / b) * 1e4) / 1e4 : null);
    const at = (x) => new Date(x.created ?? x.createdAt ?? 0);
    const orders = t.orders.filter((o) => o.livemode === live);
    const flight = {
      scheduled: 0,
      awaiting_dispatch: 0,
      searching: 0,
      searching_long: 0,
      rider_assigned: 0,
      on_the_way: 0,
    };
    for (const o of orders) {
      if (o.status === "scheduled") flight.scheduled++;
      else if (o.status === "awaiting_dispatch") flight.awaiting_dispatch++;
      else if (o.status === "searching") {
        flight.searching++;
        if (now - at(o) > 10 * 60_000) flight.searching_long++;
      } else if (o.status === "rider_assigned") flight.rider_assigned++;
      else if (o.status === "picking_up" || o.status === "in_transit") flight.on_the_way++;
    }
    const days = Array.from({ length: 14 }, (_, i) => lagos(new Date(midnight(13 - i).getTime() + 2 * H)));
    const perDay = days.map((date) => {
      const mine = orders.filter((o) => lagos(at(o)) === date);
      return {
        date,
        created: mine.length,
        delivered: mine.filter((o) => o.status === "delivered").length,
        failed: mine.filter((o) => o.status === "failed").length,
        cancelled: mine.filter((o) => o.status === "cancelled").length,
      };
    });
    const sum = (rows) => {
      const n = (k) => rows.reduce((a, r) => a + r[k], 0);
      return {
        created: n("created"),
        delivered: n("delivered"),
        failed: n("failed"),
        cancelled: n("cancelled"),
        success_rate: rate(n("delivered"), n("delivered") + n("failed")),
      };
    };
    const wallet = t.wallets[live ? "live" : "test"];
    const spent = (from, to = now) =>
      Math.max(
        0,
        wallet.transactions
          .filter((x) => ["order_hold", "order_refund"].includes(x.purpose) && at(x) >= from && at(x) < to)
          .reduce((n, x) => n + (x.type === "debit" ? x.amount : -x.amount), 0),
      );
    const lagosNow = new Date(now.getTime() + H);
    const month = new Date(Date.UTC(lagosNow.getUTCFullYear(), lagosNow.getUTCMonth(), 1) - H);
    const daily = spent(new Date(now.getTime() - 14 * D)) / 14;
    const hasWallet = !live || t.liveStatus === "APPROVED";
    const logs = t.logs.filter((l) => l.livemode === live);
    const last24 = logs.filter((l) => now - at(l) < D);
    const prior = logs.filter((l) => now - at(l) >= D && now - at(l) < 2 * D);
    const errs = (rows) => rows.filter((l) => l.status >= 400).length;
    const durations = last24.map((l) => l.durationMs).sort((a, b) => a - b);
    const pct = (p) => (durations.length ? durations[Math.max(0, Math.ceil(p * durations.length) - 1)] : null);
    const firstHour = Math.floor(now.getTime() / H) * H - 23 * H;
    const codes = new Map();
    for (const l of last24.filter((x) => x.status >= 400)) {
      const k = `${l.errorCode ?? "unknown"}|${l.status}`;
      codes.set(k, (codes.get(k) ?? 0) + 1);
    }
    const endpoints = t.endpoints.filter((e) => e.livemode === live);
    const deliveries = endpoints
      .flatMap((e) => e.deliveries)
      .filter((d) => d.event_type !== "ping" && now - new Date(d.created) < D);
    const ok = deliveries.filter((d) => d.status === "succeeded").length;
    const bad = deliveries.filter((d) => d.status === "failed").length;
    const keys = t.keys.filter((k) => k.livemode === live && usable(k));
    const soon = keys
      .filter((k) => k.expiresAt && new Date(k.expiresAt) - now <= 14 * D)
      .map((k) => new Date(k.expiresAt));
    const used = keys
      .map((k) => k.lastUsedAt)
      .filter(Boolean)
      .map((d) => new Date(d).getTime());
    return [
      200,
      {
        livemode: live,
        generated_at: now.toISOString(),
        wallet: hasWallet
          ? {
              available: wallet.available,
              held: wallet.held,
              currency: "NGN",
              low_balance_threshold: live ? (t.lowBalance?.threshold ?? null) : null,
              runway_days: daily > 0 ? Math.floor(wallet.available / daily) : null,
            }
          : null,
        orders: {
          in_flight: flight,
          today: perDay[13].created,
          yesterday: perDay[12].created,
          delivered_today: orders.filter((o) => o.status === "delivered" && lagos(at(o)) === days[13]).length,
          last_7_days: sum(perDay.slice(7)),
          previous_7_days: sum(perDay.slice(0, 7)),
          per_day: perDay.map(({ date, created, delivered }) => ({ date, created, delivered })),
        },
        spend: {
          last_7_days: spent(midnight(6)),
          previous_7_days: spent(midnight(13), midnight(6)),
          month_to_date: spent(month),
          currency: "NGN",
        },
        api: {
          requests: last24.length,
          errors: errs(last24),
          server_errors: last24.filter((l) => l.status >= 500).length,
          error_rate: rate(errs(last24), last24.length),
          previous_requests: prior.length,
          previous_error_rate: rate(errs(prior), prior.length),
          p50_ms: pct(0.5),
          p95_ms: pct(0.95),
          per_hour: Array.from({ length: 24 }, (_, i) => {
            const start = firstHour + i * H;
            const mine = last24.filter((l) => at(l).getTime() >= start && at(l).getTime() < start + H);
            return { hour: new Date(start).toISOString(), requests: mine.length, errors: errs(mine) };
          }),
          top_errors: [...codes.entries()]
            .map(([k, count]) => ({ code: k.split("|")[0], status: Number(k.split("|")[1]), count }))
            .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code))
            .slice(0, 5),
          last_request_at: logs.length
            ? logs
                .map(at)
                .sort((a, b) => b - a)[0]
                .toISOString()
            : null,
        },
        webhooks: {
          endpoints: endpoints.length,
          healthy: endpoints.filter((e) => e.status !== "disabled" && !e.failing_since).length,
          failing: endpoints.filter((e) => e.status !== "disabled" && e.failing_since).length,
          disabled: endpoints.filter((e) => e.status === "disabled").length,
          deliveries: deliveries.length,
          succeeded: ok,
          failed: bad,
          pending: endpoints.flatMap((e) => e.deliveries).filter((d) => d.status === "pending").length,
          success_rate: rate(ok, ok + bad),
        },
        keys: {
          active: keys.length,
          expiring_soon: soon.length,
          next_expiry_at: soon.length ? new Date(Math.min(...soon)).toISOString() : null,
          last_used_at: used.length ? new Date(Math.max(...used)).toISOString() : null,
        },
      },
    ];
  },
  "POST /auth/password/forgot": (req, body) => {
    const email = String(body.email ?? "")
      .trim()
      .toLowerCase();
    const user = users.get(email);
    if (user) issue(user, "reset_password", email, { quiet: true });
    return [200, { sentTo: email, expiresIn: TTL_S, resendAfter: RESEND_S }];
  },
  "POST /auth/password/reset": (req, body) => {
    const email = String(body.email ?? "")
      .trim()
      .toLowerCase();
    const user = users.get(email);
    if (!user) throw new ApiError(400, "code_invalid", "This code is no longer valid. Ask for a new one.", "code");
    if (String(body.password ?? "").length < 8)
      throw new ApiError(400, "parameter_invalid", "password must be at least 8 characters", "password");
    consume(user, `reset_password:${email}`, body.code);
    user.password = body.password;
    user.emailVerified = true;
    return [200, session(user)];
  },
  "POST /invitations/preview": (req, body) => {
    const inv = invitations.get(body.token);
    if (!inv) throw new ApiError(404, "invitation_not_found", "This invitation link isn't valid.");
    if (inv.status !== "open")
      throw new ApiError(410, "invitation_used", "This invitation was already used. Ask the team for a new one.");
    return [
      200,
      { ...inv, expiresAt: new Date(Date.now() + 6 * 864e5).toISOString(), accountExists: users.has(inv.email) },
    ];
  },
  "POST /invitations/accept": (req, body) => {
    const user = requireUser(req);
    const inv = invitations.get(body.token);
    if (!inv || inv.status !== "open")
      throw new ApiError(410, "invitation_used", "This invitation can't be used anymore.");
    inv.status = "used";
    const ada = users.get("ada@acme.test");
    const joined = [...teams.values()].find((t) => t.name === inv.teamName) ?? makeTeam(inv.teamName, ada);
    user.memberships.push({ teamId: joined.id, role: inv.role });
    return [200, { team: summary({ teamId: joined.id, role: inv.role }) }];
  },
  "POST /invitations/decline": (req, body) => {
    const inv = invitations.get(body.token);
    if (inv) inv.status = "declined";
    return [204, null];
  },
  "GET /account": (req) => [200, accountOf(requireTeam(req, "team.read").team)],
  "PATCH /account": (req, body) => {
    const { team: t } = requireTeam(req, "team.manage");
    for (const field of Object.keys(t.profile)) {
      if (!(field in body)) continue;
      const value = typeof body[field] === "string" ? body[field].trim() : body[field];
      t.profile[field] = value || null;
    }
    if (typeof body.name === "string" && body.name.trim().length >= 2) t.name = body.name.trim();
    if ("notificationEmails" in body) {
      const emails = [...new Set((body.notificationEmails ?? []).map((e) => String(e).trim().toLowerCase()))];
      const bad = emails.find((e) => !/^\S+@\S+\.\S+$/.test(e));
      if (bad) throw new ApiError(400, "parameter_invalid", `"${bad}" isn't an email address.`, "notificationEmails");
      if (emails.length > 5)
        throw new ApiError(400, "parameter_invalid", "Up to 5 notification emails.", "notificationEmails");
      t.notificationEmails = emails;
    }
    return [200, accountOf(t)];
  },
  "GET /account/onboarding": (req) => {
    const { team: t } = requireTeam(req, "team.read");
    return [
      200,
      {
        testKeyCreated: t.keys.some((k) => !k.livemode),
        testOrderCreated: t.testOrders > 0,
        webhookEndpointAdded: t.endpoints.length > 0,
      },
    ];
  },
  "POST /account/live-access": (req) => {
    const { team: t } = requireTeam(req, "live.request");
    if (["PENDING", "APPROVED", "SUSPENDED"].includes(t.liveStatus))
      throw new ApiError(409, "live_access_unavailable", "Live access was already requested for this team.");
    if (!canRequestLive(t))
      throw new ApiError(
        403,
        "verification_required",
        "Verify the team owner's email and phone number first, then ask for live access.",
      );
    Object.assign(t, { liveStatus: "PENDING", liveRequestedAt: new Date().toISOString(), liveRejectionReason: null });
    return [200, accountOf(t)];
  },

  "GET /api-keys": (req, body, params, url) => {
    const { team: t } = requireTeam(req, "keys.read");
    const live = url.searchParams.get("livemode");
    const keys = t.keys.filter((k) => usable(k) && (live === null || k.livemode === (live === "true")));
    return [200, keys.map(presentKey).reverse()];
  },
  "POST /api-keys": (req, body) => {
    const { user, team: t } = requireTeam(req, "keys.write");
    const label = String(body.label ?? "").trim();
    if (!label) throw new ApiError(400, "parameter_invalid", "label should not be empty", "label");
    if (body.livemode && t.liveStatus !== "APPROVED")
      throw new ApiError(403, "live_access_required", "Live keys need approved live access.");
    if (t.keys.filter((k) => usable(k) && k.livemode === !!body.livemode).length >= 20)
      throw new ApiError(403, "key_limit_reached", "A team can have 20 keys. Revoke one you no longer use.");
    return [201, issueKey(t, user, { label, livemode: !!body.livemode, scopes: body.scopes ?? [] })];
  },
  "POST /api-keys/:id/roll": (req, body, { id }) => {
    const { user, team: t } = requireTeam(req, "keys.write");
    const old = t.keys.find((k) => k.id === id && usable(k));
    if (!old) throw new ApiError(404, "key_not_found", "No API key with that id in this team.");
    if (old.status === "EXPIRING")
      throw new ApiError(409, "key_already_rolled", "This key was already rolled or revoked.");
    const grace = { now: 0, "1h": 3600, "24h": 86400, "7d": 604800 }[body.expiresIn];
    if (grace === undefined)
      throw new ApiError(400, "parameter_invalid", "expiresIn must be one of now, 1h, 24h, 7d", "expiresIn");
    Object.assign(
      old,
      grace
        ? { status: "EXPIRING", expiresAt: new Date(Date.now() + grace * 1000).toISOString() }
        : { status: "EXPIRED" },
    );
    return [200, issueKey(t, user, { label: old.label, livemode: old.livemode, scopes: old.scopes })];
  },
  "GET /request-logs": (req, body, params, url) => {
    const { team: t } = requireTeam(req, "logs.read");
    const q = Object.fromEntries(url.searchParams);
    const status = {
      succeeded: (s) => s < 400,
      failed: (s) => s >= 400,
      "2xx": (s) => s < 300,
      "4xx": (s) => s >= 400 && s < 500,
      "5xx": (s) => s >= 500,
    }[q.status];
    let rows = [...t.logs]
      .reverse()
      .filter(
        (l) =>
          (q.request_id
            ? l.requestId === q.request_id
            : q.livemode === undefined || l.livemode === (q.livemode === "true")) &&
          (!status || status(l.status)) &&
          (!q.method || l.method === q.method) &&
          (!q.path || l.path.toLowerCase().includes(q.path.toLowerCase())) &&
          (!q.key || l.key?.id === q.key) &&
          (!q.created_gte || l.createdAt >= q.created_gte),
      );
    const from = q.starting_after ? rows.findIndex((l) => l.id === q.starting_after) + 1 : 0;
    const limit = Number(q.limit ?? 20);
    const page = rows.slice(from, from + limit);
    return [
      200,
      {
        object: "list",
        data: page.map(({ query, ip, userAgent, requestBody, responseBody, ...row }) => row),
        has_more: rows.length > from + limit,
        url: `${D}/request-logs`,
      },
    ];
  },
  "GET /request-logs/:id": (req, body, { id }) => {
    const { team: t } = requireTeam(req, "logs.read");
    const log = t.logs.find((l) => l.id === id);
    if (!log) throw new ApiError(404, "log_not_found", "No request with that id in this team.");
    return [200, log];
  },
  "GET /webhook-endpoints": (req, body, params, url) => {
    const { team: t } = requireTeam(req, "webhooks.read");
    const live = url.searchParams.get("livemode");
    // A list object, as backend-api sends every paginated list.
    const data = t.endpoints
      .filter((e) => live === null || e.livemode === (live === "true"))
      .map(presentEndpoint)
      .reverse();
    return [200, { object: "list", data, has_more: false, url: `${D}/webhook-endpoints` }];
  },
  "POST /webhook-endpoints": (req, body) => {
    const { team: t } = requireTeam(req, "webhooks.write");
    checkUrl(body.url);
    if (!Array.isArray(body.enabled_events) || !body.enabled_events.length)
      throw new ApiError(400, "parameter_invalid", "enabled_events should not be empty", "enabled_events");
    if (body.livemode && t.liveStatus !== "APPROVED")
      throw new ApiError(403, "live_access_required", "Live endpoints need approved live access.");
    urlFree(t, !!body.livemode, body.url);
    const endpoint = {
      id: `we_${newId()}`,
      url: body.url.trim(),
      description: body.description?.trim() || null,
      enabled_events: body.enabled_events,
      status: "enabled",
      disabled_reason: null,
      failing_since: null,
      livemode: !!body.livemode,
      previous_secret_expires_at: null,
      created: new Date().toISOString(),
      secret: newSecret(),
      previousSecret: null,
      deliveries: [],
    };
    t.endpoints.push(endpoint);
    return [201, { ...presentEndpoint(endpoint), secret: endpoint.secret }];
  },
  "GET /webhook-endpoints/:id": (req, body, { id }) => [200, presentEndpoint(findEndpoint(req, id, "webhooks.read"))],
  "PATCH /webhook-endpoints/:id": (req, body, { id }) => {
    const endpoint = findEndpoint(req, id, "webhooks.write");
    if (body.url !== undefined) endpoint.url = checkUrl(body.url);
    if (body.description !== undefined) endpoint.description = body.description.trim() || null;
    if (body.enabled_events !== undefined) endpoint.enabled_events = body.enabled_events;
    if (body.disabled === true) Object.assign(endpoint, { status: "disabled", disabled_reason: "manual" });
    if (body.disabled === false)
      Object.assign(endpoint, { status: "enabled", disabled_reason: null, failing_since: null });
    return [200, presentEndpoint(endpoint)];
  },
  "DELETE /webhook-endpoints/:id": (req, body, { id }) => {
    const { team: t } = requireTeam(req, "webhooks.write");
    findEndpoint(req, id, "webhooks.write");
    t.endpoints = t.endpoints.filter((e) => e.id !== id);
    return [200, { object: "webhook_endpoint", id, deleted: true }];
  },
  "POST /webhook-endpoints/:id/roll-secret": (req, body, { id }) => {
    const endpoint = findEndpoint(req, id, "webhooks.write");
    Object.assign(endpoint, {
      previousSecret: endpoint.secret,
      previous_secret_expires_at: new Date(Date.now() + 864e5).toISOString(),
      secret: newSecret(),
    });
    return [200, { ...presentEndpoint(endpoint), secret: endpoint.secret }];
  },
  "GET /webhook-endpoints/:id/deliveries": (req, body, { id }, url) => {
    const endpoint = findEndpoint(req, id, "webhooks.read");
    const newest = [...endpoint.deliveries].reverse();
    const after = url.searchParams.get("starting_after");
    const from = after ? newest.findIndex((d) => d.id === after) + 1 : 0;
    const limit = Number(url.searchParams.get("limit") ?? 20);
    return [
      200,
      {
        object: "list",
        data: newest.slice(from, from + limit).map(presentDelivery),
        has_more: newest.length > from + limit,
        url: `${D}/webhook-endpoints/${id}/deliveries`,
      },
    ];
  },
  "POST /webhook-endpoints/:id/test": async (req, body, { id }) => {
    const endpoint = findEndpoint(req, id, "webhooks.write");
    if (endpoint.status !== "enabled")
      throw new ApiError(400, "endpoint_disabled", "This endpoint is turned off. Turn it on to send it events.");
    const ping = makeEvent(endpoint.livemode, "ping", {
      object: "ping",
      message: "A test event from Pickriders. Your endpoint received and can check it.",
      webhook_endpoint: endpoint.id,
    });
    return [200, presentDelivery(await deliver(endpoint, ping))];
  },
  "POST /webhook-endpoints/:id/resend": async (req, body, { id }) => {
    const endpoint = findEndpoint(req, id, "webhooks.write");
    const original = endpoint.deliveries.find((d) => d.event.id === body.event_id && d.event.type !== "ping");
    if (!original) throw new ApiError(404, "event_not_found", "No event with that id for this endpoint.", "event_id");
    const sent = await deliver(endpoint, original.event);
    return [
      200,
      { object: "event_resend", event_id: body.event_id, deliveries: [{ id: sent.id, webhook_endpoint: endpoint.id }] },
    ];
  },
  "POST /api-keys/:id/revoke": (req, body, { id }) => {
    const { team: t } = requireTeam(req, "keys.write");
    const key = t.keys.find((k) => k.id === id);
    if (!key) throw new ApiError(404, "key_not_found", "No API key with that id in this team.");
    if (key.status === "REVOKED") throw new ApiError(409, "key_already_revoked", "This key is already revoked.");
    Object.assign(key, { status: "REVOKED", revokedAt: new Date().toISOString() });
    return [200, presentKey(key)];
  },

  "GET /team/members": (req) => {
    const { user: me, team: t } = requireTeam(req, "team.read");
    const members = [...users.values()].flatMap((u) =>
      u.memberships
        .filter((m) => m.teamId === t.id)
        .map((m) => ({
          userId: u.id,
          name: `${u.firstname} ${u.lastname}`,
          email: u.email,
          role: m.role,
          isOwner: m.role === "TEAM_OWNER",
          isYou: u.id === me.id,
          joinedAt: m.joinedAt ?? null,
          lastLoginAt: null,
        })),
    );
    return [200, members.sort((a, b) => Number(b.isOwner) - Number(a.isOwner))];
  },
  "PATCH /team/members/:userId": (req, body, { userId }) => {
    const { user: me, team: t, role: myRole } = requireTeam(req, "team.manage");
    if (userId === me.id) throw new ApiError(403, "cannot_change_own_role", "You can't change your own role.");
    const { user, membership } = memberOf(t, userId);
    if (membership.role === "TEAM_OWNER")
      throw new ApiError(403, "role_above_yours", "You can't change the owner's role.");
    if (body.role === "TEAM_ADMIN" && myRole !== "TEAM_OWNER" && myRole !== "TEAM_ADMIN")
      throw new ApiError(403, "role_above_yours", "You can't give a role above yours.");
    membership.role = body.role;
    return [
      200,
      {
        userId,
        name: `${user.firstname} ${user.lastname}`,
        email: user.email,
        role: body.role,
        isOwner: false,
        isYou: false,
      },
    ];
  },
  "DELETE /team/members/:userId": (req, body, { userId }) => {
    const { user: me, team: t } = requireTeam(req, "team.manage");
    if (userId === me.id) throw new ApiError(400, "use_leave", "To leave the team, use Leave team.");
    const { user, membership } = memberOf(t, userId);
    if (membership.role === "TEAM_OWNER") throw new ApiError(400, "member_is_owner", "The owner can't be removed.");
    user.memberships = user.memberships.filter((m) => m !== membership);
    return [204, null];
  },
  "POST /team/members/leave": (req) => {
    const { user: me, team: t, role } = requireTeam(req, "team.read");
    if (role === "TEAM_OWNER") throw new ApiError(400, "owner_cannot_leave", "Make someone else the owner first.");
    me.memberships = me.memberships.filter((m) => m.teamId !== t.id);
    return [204, null];
  },
  "POST /team/members/transfer-ownership": (req, body) => {
    const { user: me, team: t, role } = requireTeam(req, "team.read");
    if (role !== "TEAM_OWNER") throw new ApiError(403, "not_owner", "Only the owner can transfer ownership.");
    const { user, membership } = memberOf(t, body.userId);
    membership.role = "TEAM_OWNER";
    me.memberships.find((m) => m.teamId === t.id).role = "TEAM_ADMIN";
    t.owner = user;
    return [200, []];
  },
  "GET /team/invitations": (req) => [200, requireTeam(req, "team.manage").team.invitations],
  "POST /team/invitations": (req, body) => {
    const { user: me, team: t } = requireTeam(req, "team.manage");
    const email = String(body.email ?? "")
      .trim()
      .toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new ApiError(400, "parameter_invalid", "email must be an email", "email");
    const already = [...users.values()].some((u) => u.email === email && u.memberships.some((m) => m.teamId === t.id));
    if (already) throw new ApiError(409, "already_member", "They're already in this team.", "email");
    if (t.invitations.some((i) => i.email === email && i.status === "PENDING"))
      throw new ApiError(409, "already_invited", "They already have an invitation. Resend it instead.", "email");
    const now = new Date();
    const invitation = {
      id: newId(),
      email,
      role: body.role,
      status: "PENDING",
      expired: false,
      expiresAt: new Date(now.getTime() + 7 * 864e5).toISOString(),
      invitedBy: { id: me.id, name: `${me.firstname} ${me.lastname}` },
      lastSentAt: now.toISOString(),
      sendCount: 1,
      createdAt: now.toISOString(),
    };
    t.invitations.push(invitation);
    return [201, invitation];
  },
  "POST /team/invitations/:id/resend": (req, body, { id }) => {
    const { team: t } = requireTeam(req, "team.manage");
    const inv = t.invitations.find((i) => i.id === id && i.status === "PENDING");
    if (!inv) throw new ApiError(404, "invitation_not_found", "No pending invitation with that id.");
    Object.assign(inv, { lastSentAt: new Date().toISOString(), sendCount: inv.sendCount + 1, expired: false });
    return [200, inv];
  },
  "DELETE /team/invitations/:id": (req, body, { id }) => {
    const { team: t } = requireTeam(req, "team.manage");
    const inv = t.invitations.find((i) => i.id === id && i.status === "PENDING");
    if (!inv) throw new ApiError(404, "invitation_not_found", "No pending invitation with that id.");
    inv.status = "REVOKED";
    return [200, inv];
  },
  "GET /wallet": (req, body, params, url) => {
    const { team: t } = requireTeam(req, "wallet.read");
    const live = url.searchParams.get("livemode") === "true";
    if (live && t.liveStatus !== "APPROVED")
      throw new ApiError(404, "live_wallet_not_open", "The live wallet opens when Pickriders approves live access.");
    return [200, walletOf(t, live)];
  },
  "GET /wallet/transactions": (req, body, params, url) => {
    const { team: t } = requireTeam(req, "wallet.read");
    const q = Object.fromEntries(url.searchParams);
    const rows = [...t.wallets[q.livemode === "true" ? "live" : "test"].transactions]
      .reverse()
      .filter((r) => !q.type || r.type === q.type);
    const from = q.starting_after ? rows.findIndex((r) => r.id === q.starting_after) + 1 : 0;
    const limit = Number(q.limit ?? 20);
    return [
      200,
      {
        object: "list",
        data: rows.slice(from, from + limit),
        has_more: rows.length > from + limit,
        url: `${D}/wallet/transactions`,
      },
    ];
  },
  "POST /wallet/test-funds": (req, body) => {
    const { team: t } = requireTeam(req, "wallet.fund");
    const amount = Number(body.amount);
    if (!Number.isInteger(amount) || amount < 1 || amount > 1_000_000_000)
      throw new ApiError(400, "parameter_invalid", "amount can be at most 1000000000 kobo per top-up", "amount");
    t.wallets.test.available += amount;
    record(t, false, "credit", "test_funding", amount, "Test top-up");
    return [200, walletOf(t, false)];
  },
  "POST /wallet/funding-sessions": (req, body) => {
    const { team: t } = requireTeam(req, "wallet.fund");
    if (t.liveStatus !== "APPROVED")
      throw new ApiError(403, "live_access_required", "Card top-ups fund the live wallet.");
    // Stands in for Paystack: the payment succeeds and the checkout sends the payer straight back.
    t.wallets.live.available += Number(body.amount);
    record(t, true, "credit", "wallet_funding", Number(body.amount), "Card top-up");
    return [
      200,
      {
        object: "funding_session",
        reference: `ref_${newId()}`,
        url: body.success_url,
        amount: body.amount,
        currency: "NGN",
        livemode: true,
        created: new Date().toISOString(),
      },
    ];
  },
  "GET /wallet/low-balance-alert": (req) => [200, { threshold: requireTeam(req, "wallet.read").team.lowBalance }],
  "PUT /wallet/low-balance-alert": (req, body) => {
    const { team: t } = requireTeam(req, "wallet.fund");
    t.lowBalance = body.threshold ?? null;
    return [200, { threshold: t.lowBalance }];
  },
  "GET /wallet/funding-account": (req) => {
    const { team: t } = requireTeam(req, "wallet.read");
    if (!t.fundingAccount) throw new ApiError(404, "funding_account_not_set_up", "No transfer account yet.");
    return [200, t.fundingAccount];
  },
  "POST /wallet/funding-account": (req, body) => {
    const { team: t } = requireTeam(req, "wallet.fund");
    if (!/^\d{11}$/.test(body.bvn ?? "")) throw new ApiError(400, "parameter_invalid", "bvn must be 11 digits", "bvn");
    // Paystack checks the BVN in the background; the mock has it done at once.
    t.fundingAccount = {
      object: "funding_account",
      status: "active",
      bank_name: "Wema Bank",
      account_number: "9930012345",
      account_name: `PICKRIDERS/${t.name.toUpperCase()}`,
      bvn_last4: body.bvn.slice(-4),
      failure_reason: null,
    };
    return [201, t.fundingAccount];
  },
  "GET /wallet/auto-top-up": (req) => [200, requireTeam(req, "wallet.read").team.autoTopUp],
  "PUT /wallet/auto-top-up": (req, body) => {
    const { team: t } = requireTeam(req, "wallet.fund");
    if (body.enabled && !t.autoTopUp.card) throw new ApiError(400, "card_required", "Save a card first.");
    Object.assign(t.autoTopUp, {
      enabled: !!body.enabled,
      threshold: body.threshold,
      amount: body.amount,
      disabled_reason: null,
    });
    return [200, t.autoTopUp];
  },
  "POST /wallet/auto-top-up/card": (req, body) => {
    const { team: t } = requireTeam(req, "wallet.fund");
    t.autoTopUp.card = { brand: "Visa", last4: "4081", exp_month: "12", exp_year: "2030", bank: "Test Bank" };
    t.wallets.live.available += Number(body.amount);
    record(t, true, "credit", "wallet_funding", Number(body.amount), "Card top-up");
    return [
      200,
      {
        object: "funding_session",
        reference: `ref_${newId()}`,
        url: body.success_url,
        amount: body.amount,
        currency: "NGN",
        livemode: true,
        created: new Date().toISOString(),
      },
    ];
  },
  "DELETE /wallet/auto-top-up/card": (req) => {
    const { team: t } = requireTeam(req, "wallet.fund");
    Object.assign(t.autoTopUp, { card: null, enabled: false });
    return [200, t.autoTopUp];
  },
  "GET /service-areas": (req) => {
    requireTeam(req, "orders.read");
    return [200, { object: "list", data: [AREA] }];
  },
  "POST /quotes": (req, body, params, url) => {
    const { team: t } = requireTeam(req, "orders.write");
    const live = liveFor(t, url);
    return [200, makeQuote(t, body, live)];
  },
  "POST /orders": (req, body, params, url) => {
    const { team: t } = requireTeam(req, "orders.write");
    const live = liveFor(t, url);
    // Straight from stops: price it first, then use the stored quote (it keeps the stops).
    const quoteId = body.quote_id ?? makeQuote(t, body, live).id;
    const quote = t.quotes.find((q) => q.id === quoteId);
    if (!quote) throw new ApiError(404, "resource_missing", "No quote with that id.", "quote_id");
    if (!quote.usable)
      throw new ApiError(400, "quote_used", "That quote was already used or has expired. Get a new one.", "quote_id");
    if (body.reference && t.orders.some((o) => o.reference === body.reference && o.livemode === live))
      throw new ApiError(409, "reference_taken", "Another order already has that reference.", "reference");
    const pricing = orderPricing(body.pricing);
    quote.usable = false;
    const now = new Date().toISOString();
    let drop = 0;
    const order = {
      object: "order",
      id: `ord_${newId()}`,
      type: quote.type,
      status: "searching",
      number: String(100000 + t.orders.length + 1),
      reference: body.reference ?? null,
      metadata: {},
      quote_id: quote.id,
      service_area: quote.service_area,
      pricing: {
        ...pricing,
        currency: "NGN",
        amount: quote.recommended_price,
        delivery_fee: quote.breakdown.delivery_fee,
        service_charge: quote.breakdown.service_charge,
      },
      category: body.category ?? "parcel",
      stops: quote.input.map((s) => ({
        id: `stop_${newId()}`,
        role: s.role,
        status: "pending",
        address: s.address,
        lat: s.lat,
        lng: s.lng,
        contact: s.contact ?? { name: null, phone: null },
        instructions: s.instructions ?? null,
        package: null,
        // As backend-api: a pickup shows the merchant sent (its logo copied to our storage), or the account.
        merchant:
          s.role !== "pickup"
            ? null
            : s.merchant
              ? {
                  name: s.merchant.name,
                  logo_url: s.merchant.logo_url ? `https://cdn.pickriders.test/merchant-logos/${newId()}.png` : null,
                  branch: s.merchant.branch ?? null,
                }
              : { name: t.profile.companyName ?? t.name, logo_url: null, branch: null },
        confirmation_code: s.role === "pickup" ? null : String(4821 + ++drop),
        arrived_at: null,
        completed_at: null,
        cancelled_at: null,
        proof: null,
        pending_change: null,
        tracking_url: s.role === "pickup" ? null : `https://track.pickriders.test/s/${newId()}`,
      })),
      rider: null,
      tracking_url: `https://track.pickriders.test/o/${newId()}`,
      dispatch: "auto",
      scheduled_for: null,
      cancellation: null,
      delivered_at: null,
      livemode: live,
      created: now,
      updated: now,
    };
    const w = t.wallets[live ? "live" : "test"];
    if (w.available < order.pricing.amount)
      throw new ApiError(402, "insufficient_funds", "Your wallet can't cover this order. Add money and try again.");
    w.available -= order.pricing.amount;
    w.held += order.pricing.amount;
    record(t, live, "debit", "order_hold", order.pricing.amount, `Held for order #${order.number}`, order.id);
    t.orders.push(order);
    if (!live) t.testOrders++;
    return [201, order];
  },
  "GET /orders": (req, body, params, url) => {
    const { team: t } = requireTeam(req, "orders.read");
    const live = liveFor(t, url);
    const q = Object.fromEntries(url.searchParams);
    const rows = [...t.orders]
      .reverse()
      .filter(
        (o) =>
          o.livemode === live && (!q.status || o.status === q.status) && (!q.reference || o.reference === q.reference),
      );
    const from = q.starting_after ? rows.findIndex((o) => o.id === q.starting_after) + 1 : 0;
    const limit = Number(q.limit ?? 20);
    return [
      200,
      {
        object: "list",
        data: rows.slice(from, from + limit),
        has_more: rows.length > from + limit,
        url: `${D}/orders`,
      },
    ];
  },
  "GET /orders/:id": (req, body, { id }, url) => [200, findOrder(req, id, url, "orders.read")],
  "GET /orders/:id/tracking": (req, body, { id }, url) => {
    const order = findOrder(req, id, url, "orders.read");
    const active = order.rider && !["delivered", "cancelled", "failed"].includes(order.status);
    const next = order.stops.find((s) => s.status !== "completed");
    const prev = [...order.stops].reverse().find((s) => s.status === "completed") ?? order.stops[0];
    const at =
      active && next
        ? {
            lat: (prev.lat + next.lat) / 2,
            lng: (prev.lng + next.lng) / 2,
            heading: null,
            updated_at: new Date().toISOString(),
          }
        : null;
    return [
      200,
      {
        object: "order_tracking",
        order_id: order.id,
        status: order.status,
        rider: active ? { name: order.rider.name, photo_url: null, vehicle: order.rider.vehicle, location: at } : null,
        stops: order.stops.map((s) => ({
          id: s.id,
          role: s.role,
          status: s.status,
          address: s.address,
          eta_s: s.status === "completed" ? null : 600,
          completed_at: s.completed_at,
        })),
        tracking_url: order.tracking_url,
      },
    ];
  },
  "GET /quotes/:id": (req, body, { id }) => {
    const { team: t } = requireTeam(req, "orders.read");
    const quote = t.quotes.find((q) => q.id === id);
    if (!quote) throw new ApiError(404, "quote_not_found", "No quote with that id.", "id");
    const { input, ...publicQuote } = quote;
    return [200, publicQuote];
  },
  "POST /orders/:id/reschedule": (req, body, { id }, url) => {
    const { team: t } = requireTeam(req, "orders.write");
    const order = findOrder(req, id, url, "orders.write");
    if (!["scheduled", "searching"].includes(order.status))
      throw new ApiError(409, "order_not_reschedulable", "Only an order that hasn't started can move.");
    if (!body.scheduled_for || Number.isNaN(Date.parse(body.scheduled_for)))
      throw new ApiError(400, "parameter_invalid", "scheduled_for must be a date and time.", "scheduled_for");
    Object.assign(order, { status: "scheduled", scheduled_for: new Date(body.scheduled_for).toISOString() });
    void t;
    return [200, order];
  },
  "GET /orders/:id/offers": (req, body, { id }, url) => {
    findOrder(req, id, url, "orders.read");
    return [200, { object: "list", data: [], has_more: false, url: `${PUBLIC}/orders/${id}/offers` }];
  },
  "POST /orders/:id/cancel": (req, body, { id }, url) => {
    const order = findOrder(req, id, url, "orders.write");
    if (["delivered", "cancelled", "failed"].includes(order.status))
      throw new ApiError(409, "order_not_cancellable", "This order can't be cancelled any more.");
    const charged = order.rider ? order.pricing.service_charge : 0;
    const w = t_of(req).wallets[order.livemode ? "live" : "test"];
    w.held -= order.pricing.amount;
    w.available += order.pricing.amount - charged;
    record(
      t_of(req),
      order.livemode,
      "credit",
      "order_refund",
      order.pricing.amount - charged,
      `Refund for order #${order.number}`,
      order.id,
    );
    Object.assign(order, {
      status: "cancelled",
      updated: new Date().toISOString(),
      cancellation: {
        cancelled_by: "developer",
        reason: body.reason ?? null,
        cancelled_at: new Date().toISOString(),
        charged_amount: charged,
        refunded_amount: order.pricing.amount - charged,
      },
    });
    return [200, order];
  },
  "POST /orders/:id/advance": (req, body, { id }) => {
    const { team: t } = requireTeam(req, "orders.write");
    const order = t.orders.find((o) => o.id === id && !o.livemode);
    if (!order) throw new ApiError(404, "resource_missing", "No test order with that id.", "id");
    if (["delivered", "cancelled", "failed"].includes(order.status))
      throw new ApiError(409, "order_finished", "This order is already finished.");
    do step(order);
    while (body.to && order.status !== body.to && order.status !== "delivered");
    return [200, order];
  },
};

const AREA = {
  object: "service_area",
  id: "NG-LA",
  country_code: "NG",
  country_name: "Nigeria",
  state_code: "LA",
  state_name: "Lagos",
  currency: "NGN",
  minimum_price: 300000,
  rider_search_radius_km: 20,
};
function liveFor(t, url) {
  const live = url.searchParams.get("livemode") === "true";
  if (live && t.liveStatus !== "APPROVED")
    throw new ApiError(403, "live_access_required", "Live mode needs approved live access.");
  return live;
}
function findOrder(req, id, url, permission) {
  const { team: t } = requireTeam(req, permission);
  const live = liveFor(t, url);
  const order = t.orders.find((o) => o.id === id && o.livemode === live);
  if (!order) throw new ApiError(404, "resource_missing", "No order with that id.", "id");
  return order;
}
const km = (a, b) => {
  const r = (d) => (d * Math.PI) / 180;
  const h =
    Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
};
const rolesFor = (type, n) =>
  type === "bulk" ? [...Array(n - 1).fill("pickup"), "dropoff"] : ["pickup", ...Array(n - 1).fill("dropoff")];

/**
 * An order's pricing as backend-api works it out: none is fixed (source platform); bidding and auto need
 * max_amount; the older bidding + auto_accept_after_s reads as auto with strategy lowest.
 */
function orderPricing(p) {
  const none = { max_amount: null, min_offer_percentage: null, auto_accept_after_s: null, strategy: null };
  if (!p) return { mode: "fixed", source: "platform", ...none };
  if (p.mode === "fixed") return { mode: "fixed", source: "order", ...none };
  if (p.max_amount === undefined)
    throw new ApiError(400, "parameter_invalid", "max_amount is required for bidding and auto", "pricing.max_amount");
  const offers = { max_amount: p.max_amount, min_offer_percentage: p.min_offer_percentage ?? null };
  if (p.mode === "bidding" && p.auto_accept_after_s === undefined)
    return { mode: "bidding", source: "order", strategy: null, auto_accept_after_s: null, ...offers };
  return {
    mode: "auto",
    source: "order",
    strategy: p.auto_accept?.strategy ?? "lowest",
    auto_accept_after_s: p.auto_accept?.after_s ?? p.auto_accept_after_s ?? 60,
    ...offers,
  };
}

function makeQuote(t, body, live) {
  const stops = body.stops ?? [];
  if (stops.length < 2)
    throw new ApiError(400, "parameter_invalid", "stops needs a pickup and at least one drop-off.", "stops");
  if (body.service_area !== AREA.id)
    throw new ApiError(400, "service_area_invalid", "Pickriders doesn't deliver there yet.", "service_area");
  const type = body.type ?? (stops.length > 2 ? "batch" : "single");
  const roles = rolesFor(type, stops.length);
  // As backend-api: every drop-off has a contact, and a batch pickup; a single or bulk pickup may be an errand.
  stops.forEach((s, i) => {
    if (s.merchant && roles[i] !== "pickup")
      throw new ApiError(
        400,
        "parameter_invalid",
        `A merchant only goes on a pickup stop. Move it to ${
          type === "bulk" ? "the pickup it belongs to" : "the pickup (stops.0)"
        }, or leave it out.`,
        `stops.${i}.merchant`,
      );
    if (!s.contact && (roles[i] === "dropoff" || type === "batch"))
      throw new ApiError(
        400,
        "parameter_missing",
        "Give this stop a contact: the name and phone number of the person the rider meets.",
        `stops.${i}.contact`,
      );
  });
  let distance = 0;
  for (let i = 1; i < stops.length; i++) distance += km(stops[i - 1], stops[i]);
  const fee = Math.max(300000, Math.round((distance * 15000) / 1000) * 1000);
  const quote = {
    object: "quote",
    id: `quo_${newId()}`,
    type,
    service_area: AREA.id,
    currency: "NGN",
    recommended_price: fee + 50000,
    min_price: Math.round(fee * 0.8) + 50000,
    max_price: Math.round(fee * 1.4) + 50000,
    breakdown: { delivery_fee: fee, service_charge: 50000 },
    distance_m: Math.round(distance * 1000),
    duration_s: Math.round((distance / 25) * 3600),
    stops: [],
    scheduled_for: null,
    expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    usable: true,
    livemode: live,
    created: new Date().toISOString(),
    input: stops.map((s, i) => ({ ...s, role: roles[i] })),
  };
  t.quotes.push(quote);
  const { input, ...publicQuote } = quote;
  return publicQuote;
}
/** One move of the test rider: take it, head to the pickup, arrive, collect, then each drop-off. */
function step(order) {
  const now = new Date().toISOString();
  order.updated = now;
  if (order.status === "searching") {
    order.status = "rider_assigned";
    order.rider = {
      name: "Tunde A.",
      phone: "+2348030000000",
      photo_url: null,
      rating: 4.8,
      vehicle: { make: "Bajaj", model: "Boxer", color: "Red", plate_number: "LAG 123 XY" },
    };
    return;
  }
  if (order.status === "rider_assigned") {
    order.status = "picking_up";
    order.stops[0].status = "en_route";
    return;
  }
  const stop = order.stops.find((s) => s.status !== "completed");
  if (stop.status === "pending") stop.status = "en_route";
  else if (stop.status === "en_route") Object.assign(stop, { status: "arrived", arrived_at: now });
  else Object.assign(stop, { status: "completed", completed_at: now });
  if (order.stops[0].status === "completed" && order.status === "picking_up") order.status = "in_transit";
  if (order.stops.every((s) => s.status === "completed")) {
    Object.assign(order, { status: "delivered", delivered_at: now });
    const owner = [...teams.values()].find((t) => t.orders.includes(order));
    owner.wallets.test.held -= order.pricing.amount;
  }
}
const t_of = (req) => teams.get(req.headers["x-team-id"]);
function memberOf(t, userId) {
  const user = [...users.values()].find((u) => u.id === userId);
  const membership = user?.memberships.find((m) => m.teamId === t.id);
  if (!membership) throw new ApiError(404, "member_not_found", "That person is not a member of this team.");
  return { user, membership };
}
/** A wallet transaction, as the ledger shows it. */
function record(t, live, type, purpose, amount, description, order = null) {
  const w = t.wallets[live ? "live" : "test"];
  w.transactions.push({
    object: "transaction",
    id: `txn_${newId()}`,
    type,
    purpose,
    status: "success",
    amount,
    currency: "NGN",
    balance_after: w.available + w.held,
    description,
    order,
    livemode: live,
    created: new Date().toISOString(),
  });
}
const walletOf = (t, live) => ({
  object: "wallet",
  currency: "NGN",
  available: t.wallets[live ? "live" : "test"].available,
  held: t.wallets[live ? "live" : "test"].held,
  livemode: live,
});

const newSecret = () => `whsec_${randomBytes(24).toString("base64url")}`;
const presentEndpoint = ({ secret, previousSecret, deliveries, ...endpoint }) => ({
  object: "webhook_endpoint",
  ...endpoint,
});
/** As backend-api: one endpoint per URL in each mode. */
function urlFree(t, livemode, raw, exceptId) {
  const url = new URL(String(raw).trim()).toString();
  const taken = t.endpoints.find(
    (e) => e.livemode === livemode && e.id !== exceptId && new URL(e.url).toString() === url,
  );
  if (taken)
    throw new ApiError(
      409,
      "webhook_endpoint_exists",
      `You already have a ${livemode ? "live" : "test"} endpoint for this URL (${taken.id}). Change that one's events instead of adding another.`,
      "url",
    );
}

function checkUrl(raw) {
  try {
    const url = new URL(String(raw ?? "").trim());
    if (!["http:", "https:"].includes(url.protocol)) throw new Error();
    return url.toString();
  } catch {
    throw new ApiError(400, "url_invalid", "Use a full https URL on the public internet.", "url");
  }
}
function findEndpoint(req, id, permission) {
  const { team: t } = requireTeam(req, permission);
  const endpoint = t.endpoints.find((e) => e.id === id);
  if (!endpoint) throw new ApiError(404, "resource_missing", "No webhook endpoint with that id.", "id");
  return endpoint;
}
const makeEvent = (livemode, type, object) => ({
  object: "event",
  id: `evt_${newId()}`,
  type,
  created: new Date().toISOString(),
  livemode,
  data: { object },
});
const presentDelivery = ({ event, ...d }) => ({ ...d, request_body: JSON.stringify(event) });

/** POSTs the event to the endpoint now, signed with its secret(s), and records the attempt. */
async function deliver(endpoint, event) {
  const delivery = {
    object: "webhook_delivery",
    id: `whd_${newId()}`,
    endpoint_id: endpoint.id,
    event_id: event.id,
    event_type: event.type,
    status: "delivering",
    attempt_count: 0,
    next_attempt_at: null,
    delivered_at: null,
    created: new Date().toISOString(),
    attempts: [],
    event,
  };
  endpoint.deliveries.push(delivery);

  const body = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  const secrets = [endpoint.secret];
  if (endpoint.previousSecret && new Date(endpoint.previous_secret_expires_at) > new Date())
    secrets.push(endpoint.previousSecret);
  const signature = [
    `t=${t}`,
    ...secrets.map((s) => `v1=${createHmac("sha256", s).update(`${t}.${body}`).digest("hex")}`),
  ].join(",");

  const started = Date.now();
  const attempt = { at: new Date().toISOString(), status_code: null, duration_ms: 0, response_body: null, error: null };
  try {
    const res = await fetch(endpoint.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "pickriders-signature": signature,
        "user-agent": "Pickriders-Webhooks/1.0",
      },
      body,
      signal: AbortSignal.timeout(5000),
    });
    attempt.status_code = res.status;
    attempt.response_body = (await res.text()).slice(0, 2048) || null;
    if (!res.ok) attempt.error = `The endpoint answered ${res.status}.`;
  } catch (error) {
    attempt.error = error.name === "TimeoutError" ? "No answer within 5 seconds." : "Couldn't connect to the endpoint.";
  }
  attempt.duration_ms = Date.now() - started;
  delivery.attempts.push(attempt);
  delivery.attempt_count = 1;

  const ok = attempt.status_code !== null && attempt.status_code < 300;
  if (ok) Object.assign(delivery, { status: "succeeded", delivered_at: new Date().toISOString() });
  // A ping isn't retried; anything else waits for its next try (the mock never makes it).
  else if (event.type === "ping") delivery.status = "failed";
  else Object.assign(delivery, { status: "pending", next_attempt_at: new Date(Date.now() + 60_000).toISOString() });

  if (event.type !== "ping") endpoint.failing_since = ok ? null : (endpoint.failing_since ?? attempt.at);
  return delivery;
}

const usable = (k) => k.status === "ACTIVE" || (k.status === "EXPIRING" && new Date(k.expiresAt) > new Date());
const presentKey = ({ secret, ...key }) => key;
function issueKey(t, user, { label, livemode, scopes }) {
  const secret = `sk_${livemode ? "live" : "test"}_${randomUUID().replace(/-/g, "")}`;
  const key = {
    id: newId(),
    label,
    prefix: secret.slice(0, 12),
    livemode,
    scopes,
    status: "ACTIVE",
    createdBy: { id: user.id, name: `${user.firstname} ${user.lastname}` },
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    lastUsedIp: null,
    expiresAt: null,
    revokedAt: null,
    secret,
  };
  t.keys.push(key);
  return key;
}

/** Routes are "METHOD /path/:param"; the first whose pattern fits wins. */
const compiled = Object.entries(routes).map(([key, handler]) => {
  const [method, path] = key.split(" ");
  return { method, pattern: new RegExp(`^${path.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`), handler };
});
function match(method, path) {
  for (const route of compiled) {
    const m = route.method === method && path.match(route.pattern);
    if (m) return [route.handler, m.groups ?? {}];
  }
  return [];
}

reset();
createServer(async (req, res) => {
  const url = new URL(req.url, "http://mock");
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString() || "{}") : {};
  const requestId = `req_${randomUUID().replace(/-/g, "").slice(0, 14)}`;
  const send = (status, data) => {
    res.writeHead(status, { "content-type": "application/json", "request-id": requestId });
    res.end(data == null ? undefined : JSON.stringify(data));
  };

  if (url.pathname === "/__test/reset")
    return (reset(), (incidents = []), lastSent.clear(), failing.clear(), send(204, null));
  if (url.pathname === "/__test/incident") {
    // ?title=&impact=&components=api,webhooks&message= opens one; ?resolve=<id> resolves it.
    const now = new Date().toISOString();
    const resolve = url.searchParams.get("resolve");
    if (resolve) {
      const found = incidents.find((i) => i.id === resolve);
      if (found)
        Object.assign(found, {
          status: "resolved",
          resolved_at: now,
          updates: [
            { status: "resolved", message: url.searchParams.get("message") ?? "Fixed.", at: now },
            ...found.updates,
          ],
        });
      return send(204, null);
    }
    const incident = {
      id: `inc_${newId()}`,
      title: url.searchParams.get("title") ?? "Test incident",
      status: "investigating",
      impact: url.searchParams.get("impact") ?? "minor",
      components: (url.searchParams.get("components") ?? "api").split(","),
      started_at: now,
      resolved_at: null,
      updates: [
        { status: "investigating", message: url.searchParams.get("message") ?? "We are looking into it.", at: now },
      ],
    };
    incidents.unshift(incident);
    return send(200, { id: incident.id });
  }

  // Which developer features are on (no sign-in), as backend-api answers by default: bidding is off.
  if (req.method === "GET" && url.pathname === `${D}/features`) return send(200, { bidding: false });

  // The public Developer API (what the docs' Try it calls from the browser): any origin may call it,
  // as backend-api allows, and each route is the dashboard route of the same name, as the key's team.
  if (url.pathname.startsWith(PUBLIC) && !url.pathname.startsWith(D)) {
    res.setHeader("access-control-allow-origin", "*");
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-methods": "GET,POST,PATCH,DELETE",
        "access-control-allow-headers": req.headers["access-control-request-headers"] ?? "authorization,content-type",
      });
      return res.end();
    }
    const error = (status, type, code, message) =>
      send(status, { error: { type, code, message, param: null, request_id: requestId } });
    if (req.method === "GET" && url.pathname === `${PUBLIC}/status`) {
      if (failing.has("GET /status")) return error(500, "api_error", "internal_error", "Something went wrong.");
      return send(200, statusOf(incidents));
    }
    const secret = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    if (!secret) return error(401, "authentication_error", "api_key_required", "Send your API key.");
    const owner = [...teams.values()].find((t) => t.keys.some((k) => k.secret === secret));
    const key = owner?.keys.find((k) => k.secret === secret);
    if (!key || key.status === "REVOKED")
      return error(401, "authentication_error", "api_key_invalid", "Invalid API key.");
    const path = url.pathname.slice(PUBLIC.length);
    if (req.method === "GET" && path === "/ping") return send(200, { object: "ping", ok: true });
    const mapped = path
      .replace(/^\/test\/orders\/([^/]+)\/advance$/, "/orders/$1/advance")
      .replace(/^\/test\/wallet\/fund$/, "/wallet/test-funds")
      .replace(/^\/webhook_endpoints/, "/webhook-endpoints");
    url.pathname = `${D}${mapped}`;
    url.searchParams.set("livemode", String(key.livemode));
    if (mapped === "/webhook-endpoints" && req.method === "POST") body.livemode = key.livemode;
    req.headers.authorization = `Bearer tok_${owner.owner.id}`;
    req.headers["x-team-id"] = owner.id;
  }
  if (url.pathname === "/__test/fail") return (failing.add(url.searchParams.get("route")), send(204, null));
  if (url.pathname === "/__test/code") return send(200, { code: lastSent.get(url.searchParams.get("to")) ?? null });
  if (url.pathname === "/__test/event") {
    const user = users.get(url.searchParams.get("email"));
    const own = user && teams.get(user.memberships.find((m) => m.role === "TEAM_OWNER")?.teamId);
    if (!own) return send(404, { error: { code: "no_such_team" } });
    const type = url.searchParams.get("type") ?? "order.delivered";
    const event = makeEvent(false, type, { object: "order", id: `ord_${newId()}`, status: type.split(".").pop() });
    const listening = own.endpoints.filter(
      (e) =>
        !e.livemode && e.status === "enabled" && (e.enabled_events.includes("*") || e.enabled_events.includes(type)),
    );
    for (const endpoint of listening) await deliver(endpoint, event);
    return send(200, { event_id: event.id, delivered_to: listening.length });
  }
  if (url.pathname === "/__test/member") {
    const owner = users.get(url.searchParams.get("owner"));
    const own = owner && owner.memberships.find((m) => m.role === "TEAM_OWNER");
    if (!own) return send(404, { error: { code: "no_such_team" } });
    const [firstname, lastname = "Ade"] = (url.searchParams.get("name") ?? "Bo Ade").split(" ");
    const person = makeUser({
      firstname,
      lastname,
      email: url.searchParams.get("email"),
      phone: "2348035550000",
      password: "correct-horse-1",
    });
    person.emailVerified = person.phoneVerified = true;
    person.memberships.push({
      teamId: own.teamId,
      role: url.searchParams.get("role") ?? "TEAM_DEVELOPER",
      joinedAt: new Date().toISOString(),
    });
    return send(204, null);
  }
  if (url.pathname === "/__test/requests") {
    const user = users.get(url.searchParams.get("email"));
    const own = user && teams.get(user.memberships.find((m) => m.role === "TEAM_OWNER")?.teamId);
    if (!own) return send(404, { error: { code: "no_such_team" } });
    const key = own.keys.find((k) => !k.livemode) ?? null;
    const n = Number(url.searchParams.get("n") ?? 5);
    const kinds = [
      {
        method: "POST",
        path: "/developer/api/v1/quotes",
        status: 200,
        body: { type: "single", service_area: "NG-LA" },
        res: { object: "quote", id: "quo_1", recommended_price: 350000 },
      },
      {
        method: "POST",
        path: "/developer/api/v1/orders",
        status: 201,
        body: { quote_id: "quo_1", reference: "shop-42", contact: { phone: "[redacted]" } },
        res: { object: "order", id: "ord_1", status: "searching" },
      },
      { method: "GET", path: "/developer/api/v1/orders/ord_1", status: 200, res: { object: "order", id: "ord_1" } },
      {
        method: "POST",
        path: "/developer/api/v1/orders",
        status: 402,
        body: { quote_id: "quo_2" },
        res: {
          error: {
            type: "insufficient_funds_error",
            code: "insufficient_funds",
            message: "Your wallet can't cover this order.",
          },
        },
        errorType: "insufficient_funds_error",
        errorCode: "insufficient_funds",
      },
      {
        method: "GET",
        path: "/developer/api/v1/wallet",
        status: 500,
        res: { error: { type: "api_error", code: "internal_error" } },
        errorType: "api_error",
        errorCode: "internal_error",
      },
    ];
    const made = [];
    for (let i = 0; i < n; i++) {
      const kind = kinds[i % kinds.length];
      const log = {
        id: newId(),
        requestId: `req_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
        method: kind.method,
        path: kind.path,
        status: kind.status,
        durationMs: 40 + ((i * 37) % 300),
        livemode: false,
        key: key ? { id: key.id, label: key.label, prefix: key.prefix } : null,
        errorType: kind.errorType ?? null,
        errorCode: kind.errorCode ?? null,
        createdAt: new Date(Date.now() - (n - i) * 60_000).toISOString(),
        query: null,
        ip: "102.89.34.10",
        userAgent: "pickriders-node/1.0.0",
        requestBody: kind.body ?? null,
        responseBody: kind.res,
      };
      own.logs.push(log);
      made.push(log.requestId);
    }
    return send(200, { requestIds: made });
  }
  if (url.pathname === "/__test/history") {
    const user = users.get(url.searchParams.get("email"));
    const own = user && teams.get(user.memberships.find((m) => m.role === "TEAM_OWNER")?.teamId);
    if (!own) return send(404, { error: { code: "no_such_team" } });
    const days = Number(url.searchParams.get("days") ?? 30);
    for (let d = days - 1; d >= 0; d--) {
      // A weekly rhythm with a rising trend, so the chart has a shape.
      const n = Math.round(3 + (days - d) / 4 + 3 * Math.sin(d / 1.2) + (d % 7 === 0 ? -2 : 0));
      for (let i = 0; i < Math.max(0, n); i++) {
        const created = new Date(Date.now() - d * 864e5 - i * 6e5).toISOString();
        // Today's first few are still moving, so Home's "orders in motion" has something to show.
        const moving = ["searching", "rider_assigned", "in_transit", "picking_up"];
        const status =
          d === 0 && i < moving.length ? moving[i] : i % 9 === 4 ? "failed" : i % 11 === 5 ? "cancelled" : "delivered";
        const n = own.orders.length + 1001;
        const [from, to] = HISTORY_PLACES[(d + i) % HISTORY_PLACES.length];
        own.orders.push({
          object: "order",
          id: `ord_${newId()}`,
          number: `PR${n}`,
          reference: i % 3 === 0 ? `ACME-${n}` : null,
          livemode: false,
          status,
          type: "single",
          stops: [
            { role: "pickup", address: from, status: "completed" },
            { role: "dropoff", address: to, status: status === "delivered" ? "completed" : "pending" },
          ],
          pricing: { amount: 150_000 + (i % 4) * 25_000, currency: "NGN" },
          created,
          updated: created,
        });
        if (status !== "cancelled") {
          own.wallets.test.transactions.push({
            object: "transaction",
            id: `txn_${newId()}`,
            type: "debit",
            purpose: "order_hold",
            status: "success",
            amount: 150_000 + (i % 4) * 25_000,
            currency: "NGN",
            livemode: false,
            created,
          });
        }
      }
    }
    return send(204, null);
  }
  if (url.pathname === "/__test/join") {
    const user = users.get(url.searchParams.get("email"));
    const owner = makeUser({
      firstname: "Kemi",
      lastname: "Ade",
      email: `owner.${newId()}@globex.test`,
      phone: "2348039990000",
      password: "x",
    });
    const t = makeTeam(url.searchParams.get("name"), owner);
    owner.memberships.push({ teamId: t.id, role: "TEAM_OWNER" });
    user.memberships.push({ teamId: t.id, role: url.searchParams.get("role") ?? "TEAM_VIEWER" });
    return send(204, null);
  }
  if (url.pathname === "/__test/setup") {
    // Every setup step done (test key, test order, webhook endpoint, live approved); failing=1 makes the endpoint fail.
    const user = users.get(url.searchParams.get("email"));
    const own = user && teams.get(user.memberships.find((m) => m.role === "TEAM_OWNER")?.teamId);
    if (!own) return send(404, { error: { code: "no_such_team" } });
    if (!own.keys.some((k) => !k.livemode)) issueKey(own, user, { label: "Server", livemode: false, scopes: [] });
    own.testOrders = Math.max(own.testOrders, 1);
    const failing = url.searchParams.get("failing") === "1";
    own.endpoints.push({
      id: `we_${newId()}`,
      url: "https://acme.example/hooks",
      description: null,
      enabled_events: ["*"],
      status: "enabled",
      disabled_reason: null,
      failing_since: failing ? new Date(Date.now() - 864e5).toISOString() : null,
      livemode: false,
      previous_secret_expires_at: null,
      created: new Date().toISOString(),
      secret: newSecret(),
      previousSecret: null,
      deliveries: [],
    });
    Object.assign(own, {
      liveStatus: "APPROVED",
      liveRequestedAt: own.liveRequestedAt ?? new Date().toISOString(),
      liveReviewedAt: new Date().toISOString(),
    });
    return send(204, null);
  }
  if (url.pathname === "/__test/team" || url.pathname === "/__test/order") {
    const user = users.get(url.searchParams.get("email"));
    const own = user && teams.get(user.memberships.find((m) => m.role === "TEAM_OWNER")?.teamId);
    if (!own) return send(404, { error: { code: "no_such_team" } });
    if (url.pathname === "/__test/order") own.testOrders++;
    else {
      const status = url.searchParams.get("liveStatus");
      const reason = url.searchParams.get("reason");
      Object.assign(own, {
        liveStatus: status,
        liveReviewedAt: ["APPROVED", "REJECTED", "SUSPENDED"].includes(status) ? new Date().toISOString() : null,
        liveRequestedAt: status === "NOT_REQUESTED" ? null : (own.liveRequestedAt ?? new Date().toISOString()),
        liveRejectionReason: status === "REJECTED" ? reason : null,
        liveSuspensionReason: status === "SUSPENDED" ? reason : null,
      });
    }
    return send(204, null);
  }

  const [handler, params] = url.pathname.startsWith(D) ? match(req.method, url.pathname.slice(D.length)) : [];
  if (!handler)
    return send(404, {
      error: {
        type: "not_found_error",
        code: "route_not_found",
        message: "No such route.",
        param: null,
        request_id: requestId,
      },
    });
  const routeKey = `${req.method} ${url.pathname.slice(D.length)}`;
  if (failing.has(routeKey))
    return send(500, {
      error: {
        type: "api_error",
        code: "internal_error",
        message: "Something went wrong on our side. Try again in a moment.",
        param: null,
        request_id: requestId,
      },
    });
  try {
    await new Promise((r) => setTimeout(r, Number(process.env.MOCK_API_LATENCY_MS ?? 250)));
    const [status, data] = await handler(req, body, params, url);
    send(status, data);
  } catch (error) {
    if (!(error instanceof ApiError)) {
      // A bug in the mock answers 500, as the API would, instead of taking every later test down.
      console.error(error);
      return send(500, {
        error: {
          type: "api_error",
          code: "internal_error",
          message: String(error),
          param: null,
          request_id: requestId,
        },
      });
    }
    send(error.status, {
      error: {
        type: typeFor(error.status),
        code: error.code,
        message: error.message,
        param: error.param,
        request_id: requestId,
      },
    });
  }
}).listen(PORT, "127.0.0.1", () => console.log(`mock API on http://127.0.0.1:${PORT}`));
