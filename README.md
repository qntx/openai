<!-- markdownlint-disable MD033 MD041 -->

# openai

openai is a drop-in OpenAI TypeScript client with transparent [x402](https://www.x402.org/) payment support.

User documentation lives in [docs/](docs/); contributor rules live in [AGENTS.md](AGENTS.md).

## Retries

SDK retries are disabled by default (`maxRetries: 0`) because every retried request that hits a 402 signs and may settle a new payment. Pass `maxRetries` > 0 to opt back in; a retry after a paid request (timeout, 408/409/429/5xx) can settle another payment.

Each request signs once. `@x402/fetch` signs at most once more, only when an x402 `onPaymentResponse` hook reports a recovered result (a corrective 402 for cumulative batch-settlement vouchers, which replaces a rejected voucher rather than paying twice); a custom hook returning a recovered result therefore makes the client sign once more and must only do so for cumulative-voucher schemes.

With `maxRetries` > 0, the SDK also retries errors thrown by the payment fetch, for example a timeout or network error on the paid request.

## `withOptions`

`client.withOptions({...})` returns a new `X402OpenAI` that inherits the payment configuration and the `maxRetries: 0` default; any field passed in overrides, and invalid payment combinations are rejected by the constructor's validation instead of producing a partially configured client. The upstream `provider` option is not supported and is rejected in both the constructor and `withOptions`, because a provider runtime controls auth, base URL, and fetch, which conflicts with the x402 payment lifecycle.

Every copy owns an independent payment lifecycle: it keeps paying after the original is closed, and closing the copy does not affect the original. Call `close()` (or `await using`) on every copy once it is done being used — this matters most for `keeta` and `tvm` clients, whose underlying handles are only released by `close()`.

## License

Licensed under the MIT License ([LICENSE](LICENSE) or <https://opensource.org/licenses/MIT>).

Unless you explicitly state otherwise, any contribution intentionally submitted for inclusion in this project shall be licensed as above, without any additional terms or conditions.

---

<div align="center">

A **[QuantX](https://qntx.org)** open-source project.

<a href="https://qntx.org"><img alt="QuantX" width="369" src="https://raw.githubusercontent.com/qntx/.github/main/profile/qntx.svg" /></a>

Code is law. We write both.

</div>
