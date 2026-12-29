import { x402Client, type SchemeNetworkClient } from "@x402/fetch";
import { APIConnectionTimeoutError, APIError, InternalServerError } from "openai";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { X402OpenAI } from "../src/client.ts";

const NETWORK = "eip155:8453";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("X402OpenAI retries", () => {
  it("defaults maxRetries to 0", () => {
    const { client: paymentClient } = createPaymentClient();
    expect(new X402OpenAI({ x402Client: paymentClient }).maxRetries).toBe(0);
    expect(new X402OpenAI({ x402Client: paymentClient, maxRetries: undefined }).maxRetries).toBe(0);
    expect(new X402OpenAI({ x402Client: paymentClient, maxRetries: 3 }).maxRetries).toBe(3);
  });

  it("paid request timeout signs once and reaches the caller", async () => {
    const harness = createHarness([hangUntilAbort]);
    const error = await rejectionOf(harness.client.models.list());
    expect(error).toBeInstanceOf(APIConnectionTimeoutError);
    expect(harness.signatures()).toBe(1);
    expect(harness.counts.fetchCalls).toBe(2);
  });

  it("paid request 503 signs once and reaches the caller", async () => {
    const harness = createHarness([serviceUnavailable]);
    const error = await rejectionOf(harness.client.models.list());
    expect(error).toBeInstanceOf(InternalServerError);
    expect((error as APIError).status).toBe(503);
    expect(harness.signatures()).toBe(1);
    expect(harness.counts.fetchCalls).toBe(2);
  });

  it("explicit maxRetries 2 can sign again", async () => {
    const harness = createHarness([serviceUnavailable], { maxRetries: 2 });
    const error = await rejectionOf(harness.client.models.list());
    expect(error).toBeInstanceOf(InternalServerError);
    expect((error as APIError).status).toBe(503);
    expect(harness.signatures()).toBe(3);
    expect(harness.counts.fetchCalls).toBe(6);
  });

  it("paid 402 returns without a second signature", async () => {
    const harness = createHarness([plainPaymentRequired]);
    const error = await rejectionOf(harness.client.models.list());
    expect(error).toBeInstanceOf(APIError);
    expect((error as APIError).status).toBe(402);
    expect(harness.signatures()).toBe(1);
    expect(harness.counts.fetchCalls).toBe(2);
  });

  it("recovered result re-signs once", async () => {
    const { client: paymentClient, signatures } = createPaymentClient();
    let hookCalls = 0;
    paymentClient.onPaymentResponse(async () => {
      hookCalls += 1;
      return hookCalls === 1 ? { recovered: true as const } : undefined;
    });
    const counts = installFetch([plainPaymentRequired, modelsList]);
    const client = new X402OpenAI({ x402Client: paymentClient, timeout: 1_000 });

    await expect(client.models.list()).resolves.toBeDefined();
    expect(signatures()).toBe(2);
    expect(counts.fetchCalls).toBe(3);
  });
});

type PaidStep = (request: Request) => Response | Promise<Response>;

function createHarness(steps: PaidStep[], options: { maxRetries?: number } = {}) {
  const { client: paymentClient, signatures } = createPaymentClient();
  const counts = installFetch(steps);
  const client = new X402OpenAI({
    x402Client: paymentClient,
    timeout: 50,
    ...options,
  });
  return { client, counts, signatures };
}

function createPaymentClient() {
  let signatures = 0;
  const scheme: SchemeNetworkClient = {
    scheme: "exact",
    findDefaultAsset(asset: string) {
      return asset.toLowerCase() === USDC.toLowerCase()
        ? { asset: USDC, decimals: 6, symbol: "USDC" }
        : undefined;
    },
    async createPaymentPayload() {
      signatures += 1;
      return { x402Version: 2, payload: { signature: signatures } };
    },
  };
  return {
    client: new x402Client().register(NETWORK, scheme),
    signatures: () => signatures,
  };
}

function installFetch(steps: PaidStep[]) {
  const counts = { fetchCalls: 0, paidCalls: 0 };
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    counts.fetchCalls += 1;
    const request = input instanceof Request ? input : new Request(input, init);
    if (!request.headers.has("PAYMENT-SIGNATURE") && !request.headers.has("X-PAYMENT")) {
      return initialPaymentRequired();
    }
    counts.paidCalls += 1;
    const step = steps[Math.min(counts.paidCalls - 1, steps.length - 1)]!;
    return step(request);
  }) as typeof fetch;
  return counts;
}

function initialPaymentRequired(): Response {
  const paymentRequired = {
    x402Version: 2,
    resource: { url: "https://llm.qntx.org/v1/models" },
    accepts: [
      {
        scheme: "exact",
        network: NETWORK,
        asset: USDC,
        amount: "1",
        payTo: "0x0000000000000000000000000000000000000001",
        maxTimeoutSeconds: 300,
        extra: {},
      },
    ],
  };
  return new Response("{}", {
    status: 402,
    headers: {
      "content-type": "application/json",
      "PAYMENT-REQUIRED": Buffer.from(JSON.stringify(paymentRequired)).toString("base64"),
    },
  });
}

function serviceUnavailable(): Response {
  return new Response(JSON.stringify({ error: { message: "upstream error" } }), {
    status: 503,
    headers: { "content-type": "application/json", "retry-after-ms": "0" },
  });
}

function plainPaymentRequired(): Response {
  return new Response(JSON.stringify({ error: { message: "payment required" } }), {
    status: 402,
    headers: { "content-type": "application/json" },
  });
}

function modelsList(): Response {
  return new Response(JSON.stringify({ object: "list", data: [] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function hangUntilAbort(request: Request): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const abort = () => reject(new DOMException("The operation was aborted", "AbortError"));
    if (request.signal.aborted) {
      abort();
      return;
    }
    request.signal.addEventListener("abort", abort, { once: true });
  });
}

async function rejectionOf(promise: PromiseLike<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected request to reject");
}
