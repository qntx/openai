import { x402Client, type SchemeNetworkClient } from "@x402/fetch";
import { APIConnectionError } from "openai";
import { afterEach, describe, expect, it } from "vite-plus/test";
import type { X402OpenAIOptions } from "../src/client.ts";
import { X402OpenAI } from "../src/client.ts";

const NETWORK = "eip155:8453";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const EVM_KEY = "0xac0974dac38f24671676c33098b7abf185c4d7b8d04844c06a56a24126c6dcbd" as const;
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("X402OpenAI.withOptions", () => {
  it("returns a new X402OpenAI that inherits client options", () => {
    const client = new X402OpenAI({ x402Client: new x402Client(), timeout: 123 });
    const copy = client.withOptions({ timeout: 5_000 });
    expect(copy).toBeInstanceOf(X402OpenAI);
    expect(copy).not.toBe(client);
    expect(copy.baseURL).toBe("https://llm.qntx.org/v1");
    expect(copy.timeout).toBe(5_000);
    expect(client.timeout).toBe(123);
  });

  it("keeps maxRetries 0 unless explicitly overridden", () => {
    const client = new X402OpenAI({ x402Client: new x402Client() });
    expect(client.withOptions({}).maxRetries).toBe(0);
    expect(client.withOptions({ timeout: 5 }).maxRetries).toBe(0);
    expect(client.withOptions({ maxRetries: 3 }).maxRetries).toBe(3);
    const retrying = new X402OpenAI({ x402Client: new x402Client(), maxRetries: 2 });
    expect(retrying.withOptions({}).maxRetries).toBe(2);
  });

  it("preserves a pre-built x402Client", async () => {
    const { client: paymentClient, signatures } = createPaymentClient();
    const counts = installFetch([modelsList]);
    const copy = new X402OpenAI({ x402Client: paymentClient, timeout: 1_000 }).withOptions({});
    await expect(copy.models.list()).resolves.toBeDefined();
    expect(signatures()).toBe(1);
    expect(counts.fetchCalls).toBe(2);
  });

  it("preserves chain-key payment configuration", async () => {
    const counts = installFetch([modelsList]);
    const copy = new X402OpenAI({ evm: EVM_KEY, timeout: 1_000 }).withOptions({});
    await expect(copy.models.list()).resolves.toBeDefined();
    expect(counts.paidCalls).toBe(1);
    expect(counts.fetchCalls).toBe(2);
  });

  it("gives the copy an independent payment lifecycle", async () => {
    const { client: paymentClient, signatures } = createPaymentClient();
    const counts = installFetch([modelsList]);
    const client = new X402OpenAI({ x402Client: paymentClient, timeout: 1_000 });
    const copy = client.withOptions({});
    await client.close();
    await expect(copy.models.list()).resolves.toBeDefined();
    expect(signatures()).toBe(1);
    expect(counts.paidCalls).toBe(1);
    await copy.close();
    const error = await rejectionOf(client.models.list());
    expect(error).toBeInstanceOf(APIConnectionError);
    const cause = (error as APIConnectionError).cause;
    expect(cause).toBeInstanceOf(Error);
    expect((cause as Error).message).toBe("X402OpenAI is closed");
  });

  it("keeps the original usable after the copy is closed", async () => {
    const { client: paymentClient, signatures } = createPaymentClient();
    installFetch([modelsList]);
    const client = new X402OpenAI({ x402Client: paymentClient, timeout: 1_000 });
    const copy = client.withOptions({});
    await copy.close();
    await expect(client.models.list()).resolves.toBeDefined();
    expect(signatures()).toBe(1);
  });

  it("withOptions on a closed client still produces a usable copy", async () => {
    const { client: paymentClient, signatures } = createPaymentClient();
    const counts = installFetch([modelsList]);
    const client = new X402OpenAI({ x402Client: paymentClient, timeout: 1_000 });
    await client.close();
    const copy = client.withOptions({});
    await expect(copy.models.list()).resolves.toBeDefined();
    expect(signatures()).toBe(1);
    expect(counts.paidCalls).toBe(1);
  });

  it("rejects combining x402Client with the existing chain keys", () => {
    const client = new X402OpenAI({ evm: EVM_KEY });
    expect(() => client.withOptions({ x402Client: new x402Client() })).toThrow("Cannot combine");
  });

  it("rejects adding chain keys to a pre-built x402Client", () => {
    const client = new X402OpenAI({ x402Client: new x402Client() });
    expect(() => client.withOptions({ evm: EVM_KEY })).toThrow("Cannot combine");
  });

  it("allows replacing a pre-built x402Client", async () => {
    const first = createPaymentClient();
    const second = createPaymentClient();
    const counts = installFetch([modelsList]);
    const client = new X402OpenAI({ x402Client: first.client, timeout: 1_000 });
    const copy = client.withOptions({ x402Client: second.client });
    await expect(copy.models.list()).resolves.toBeDefined();
    expect(second.signatures()).toBe(1);
    expect(first.signatures()).toBe(0);
    expect(counts.paidCalls).toBe(1);
  });

  it("allows replacing chain keys with a pre-built x402Client", async () => {
    const { client: paymentClient, signatures } = createPaymentClient();
    const counts = installFetch([modelsList]);
    const client = new X402OpenAI({ evm: EVM_KEY, timeout: 1_000 });
    const copy = client.withOptions({ evm: undefined, x402Client: paymentClient });
    await expect(copy.models.list()).resolves.toBeDefined();
    expect(signatures()).toBe(1);
    expect(counts.paidCalls).toBe(1);
  });

  it("rejects a provider override instead of producing an unpaid copy", () => {
    const client = new X402OpenAI({ evm: EVM_KEY });
    expect(() =>
      client.withOptions({
        provider: {},
        apiKey: undefined,
        baseURL: undefined,
      } as Partial<X402OpenAIOptions>),
    ).toThrow("'provider' is not supported");
  });
});

type PaidStep = (request: Request) => Response | Promise<Response>;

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
        extra: { name: "USD Coin", version: "2" },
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

function modelsList(): Response {
  return new Response(JSON.stringify({ object: "list", data: [] }), {
    status: 200,
    headers: { "content-type": "application/json" },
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
