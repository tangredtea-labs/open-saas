import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { getDailyPageViews as google } from "../src/analytics/providers/googleAnalyticsUtils";
import { getDailyPageViews as plausible } from "../src/analytics/providers/plausibleAnalyticsUtils";
import { generateGptResponse } from "../src/demo-ai-app/operations";
import {
  hasActiveSubscription,
  PaymentPlanId,
  SubscriptionStatus,
} from "../src/payment/plans";
import { processWebhookEventOnce } from "../src/payment/processedWebhookEvent";
import {
  selectCurrentSubscriptionState,
  syncUserSubscription,
} from "../src/payment/subscription";
import { getPaginatedUsers } from "../src/user/operations";

const fixture = vi.hoisted(() => ({
  completion: vi.fn(),
  report: vi.fn(),
  mail: vi.fn(),
}));
vi.mock("wasp/server", () => ({
  env: {
    OPENAI_MODEL: "fixture-model",
    STRIPE_API_KEY: "fixture",
    get STRIPE_WEBHOOK_SECRET() {
      return tag;
    },
    PAYMENTS_CREDITS_10_PLAN_ID: "price_credit",
    PAYMENTS_PRO_SUBSCRIPTION_PLAN_ID: "price_pro",
    GOOGLE_ANALYTICS_PRIVATE_KEY: "",
    PLAUSIBLE_BASE_URL: "https://fixture.invalid",
  },
  get prisma() {
    return db;
  },
}));
vi.mock("wasp/server/email", () => ({ emailSender: { send: fixture.mail } }));
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: fixture.completion } };
  },
}));
vi.mock("@google-analytics/data", () => ({
  BetaAnalyticsDataClient: class {
    runReport = fixture.report;
  },
}));
const url = new URL(process.env.DATABASE_URL ?? "http://invalid");
if (
  !["postgres:", "postgresql:"].includes(url.protocol) ||
  !["localhost", "127.0.0.1"].includes(url.hostname) ||
  !url.pathname.endsWith("_test") ||
  url.search
)
  throw Error("Use a disposable local PostgreSQL database ending in _test");
const db = new PrismaClient();
const tag = randomUUID();
const email = (id: string) => id + "-" + tag + "@example.invalid";
afterAll(async () => {
  await db.gptResponse.deleteMany({
    where: { user: { email: { endsWith: tag + "@example.invalid" } } },
  });
  await db.user.deleteMany({
    where: { email: { endsWith: tag + "@example.invalid" } },
  });
  await db.processedWebhookEvent.deleteMany({
    where: { paymentProcessorEventId: { startsWith: tag } },
  });
  await db.$disconnect();
});

it("rolls back both claim and balance, then applies concurrent retries exactly once", async () => {
  const { id } = await db.user.create({
    data: { email: email("buyer"), credits: 0 },
  });
  const event = { paymentProcessorEventId: tag, eventType: "invoice.paid" };
  const credit = async (user: PrismaClient["user"]) => {
    await user.update({ where: { id }, data: { credits: { increment: 10 } } });
  };
  await expect(
    processWebhookEventOnce(db, event, async (user) => {
      await credit(user);
      throw Error("interrupted");
    }),
  ).rejects.toThrow("interrupted");
  expect(
    await db.processedWebhookEvent.count({
      where: { paymentProcessorEventId: tag },
    }),
  ).toBe(0);
  expect((await db.user.findUniqueOrThrow({ where: { id } })).credits).toBe(0);
  await Promise.all(
    Array.from({ length: 6 }, () => processWebhookEventOnce(db, event, credit)),
  );
  expect((await db.user.findUniqueOrThrow({ where: { id } })).credits).toBe(10);
});

it("keeps active or trial access through scheduled cancellation and refreshes from the processor", async () => {
  const user = await db.user.create({
    data: { paymentProcessorUserId: tag, email: email("trial") },
  });
  const active = {
    paymentPlanId: PaymentPlanId.Pro,
    status: SubscriptionStatus.Trialing,
    cancelAtPeriodEnd: true,
    currentPeriodEnd: new Date(Date.now() + 86400000),
  };
  const canceled = {
    ...active,
    status: SubscriptionStatus.Canceled,
    cancelAtPeriodEnd: false,
  };
  expect(selectCurrentSubscriptionState([canceled, active])).toEqual(active);
  for (const state of [active, active, canceled]) {
    await syncUserSubscription(tag, async () => state, db.user);
    const updated = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(hasActiveSubscription(updated)).toBe(state === active);
    expect(updated.cancelAtPeriodEnd).toBe(state.cancelAtPeriodEnd);
    expect(updated.currentPeriodEnd).toEqual(state.currentPeriodEnd);
  }
  expect(fixture.mail).toHaveBeenCalledTimes(1);
});

it("reserves before calling the configured AI, refunds failure and allows only one concurrent spend", async () => {
  const user = await db.user.create({
    data: { email: email("ai"), credits: 1 },
  });
  const call = () =>
    generateGptResponse({ hours: 3 }, {
      user,
      entities: { User: db.user, Task: db.task, GptResponse: db.gptResponse },
    } as never);
  fixture.completion.mockRejectedValueOnce(Error("offline"));
  await expect(call()).rejects.toThrow("offline");
  expect(
    (await db.user.findUniqueOrThrow({ where: { id: user.id } })).credits,
  ).toBe(1);
  fixture.completion.mockResolvedValue({
    choices: [
      {
        message: {
          tool_calls: [
            {
              type: "function",
              function: {
                arguments: JSON.stringify({ tasks: [], taskItems: [] }),
              },
            },
          ],
        },
      },
    ],
  });
  const outcomes = await Promise.allSettled([call(), call()]);
  expect(outcomes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(fixture.completion).toHaveBeenCalledTimes(2);
  expect(fixture.completion).toHaveBeenCalledWith(
    expect.objectContaining({ model: "fixture-model" }),
  );
  expect(
    (await db.user.findUniqueOrThrow({ where: { id: user.id } })).credits,
  ).toBe(0);
});

it("paginates equal usernames deterministically, scopes filters and rejects non-admin reads", async () => {
  await db.user.createMany({
    data: Array.from({ length: 15 }, (_, i) => ({
      email: email("page" + i),
      subscriptionStatus: "paused",
    })),
  });
  const read = (skipPages: number, isAdmin = true) =>
    getPaginatedUsers(
      {
        skipPages,
        filter: {
          emailContains: tag,
          subscriptionStatusIn: [SubscriptionStatus.Paused],
        },
      },
      { user: { isAdmin }, entities: { User: db.user } } as never,
    );
  await expect(read(0, false)).rejects.toThrow("Only admins");
  const first = await read(0),
    last = await read(1);
  expect(first.totalPages).toBe(2);
  const ids = [...first.users, ...last.users].map((u) => u.id);
  expect(new Set(ids).size).toBe(15);
  expect(ids).toEqual([...ids].sort());
});
it("reports -100% for zero traffic on both providers", async () => {
  const fetch = vi.fn();
  for (const value of [10, 0, 10]) {
    fetch.mockResolvedValueOnce(
      Response.json({ results: { pageviews: { value } } }),
    );
    fixture.report.mockResolvedValueOnce([
      { rows: value ? [{ metricValues: [{ value: String(value) }] }] : [] },
    ]);
  }
  vi.stubGlobal("fetch", fetch);
  for (const read of [google, plausible])
    expect((await read()).prevDayViewsChangePercent).toBe("-100");
});

it("accepts a signed Stripe retry once and refreshes a later-page subscription after the first sync fails", async () => {
  const { stripeApi } = await import("../src/payment/stripe/stripeApi");
  const { stripeWebhook } = await import("../src/payment/stripe/webhook");
  const customer = tag + "-stripe";
  await db.user.create({
    data: {
      email: email("stripe"),
      paymentProcessorUserId: customer,
      credits: 0,
    },
  });
  const payload = JSON.stringify({
    id: tag + "-invoice",
    type: "invoice.paid",
    data: {
      object: {
        customer,
        lines: {
          data: [{ pricing: { price_details: { price: "price_credit" } } }],
        },
        status_transitions: { paid_at: 1730000000 },
      },
    },
  });
  const signature = stripeApi.webhooks.generateTestHeaderString({
    payload,
    secret: tag,
  });
  const lookup = vi.spyOn(stripeApi.subscriptions, "list");
  lookup
    .mockImplementationOnce(() => {
      throw Error("offline");
    })
    .mockReturnValue({
      async *[Symbol.asyncIterator]() {
        for (const status of ["canceled", "active"])
          yield {
            status,
            cancel_at_period_end: true,
            items: {
              data: [
                { price: { id: "price_pro" }, current_period_end: 1900000000 },
              ],
            },
          };
      },
    } as never);
  const invoke = async () => {
    const response = {
      status: vi.fn().mockReturnThis(),
      send: vi.fn(),
      json: vi.fn(),
    };
    await stripeWebhook(
      {
        body: Buffer.from(payload),
        headers: { "stripe-signature": signature },
      } as never,
      response as never,
      { entities: { User: db.user } } as never,
    );
    return response.status.mock.calls[0][0];
  };
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await invoke()).toBe(400);
  expect(log).toHaveBeenCalled();
  expect(await invoke()).toBe(204);
  expect(
    await db.user.findUniqueOrThrow({
      where: { paymentProcessorUserId: customer },
    }),
  ).toMatchObject({
    credits: 10,
    subscriptionStatus: "active",
    subscriptionPlan: "pro",
    cancelAtPeriodEnd: true,
  });
});
