<!-- markdownlint-disable MD033 MD041 -->

# openai

openai is a drop-in OpenAI TypeScript client with transparent [x402](https://www.x402.org/) payment support.

User documentation lives in [docs/](docs/); contributor rules live in [AGENTS.md](AGENTS.md).

## Retries

SDK retries are disabled by default (`maxRetries: 0`) because every retried request that hits a 402 signs and may settle a new payment. Pass `maxRetries` > 0 to opt back in; a retry after a paid request (timeout, 408/409/429/5xx) can settle another payment.

Each request signs once. `@x402/fetch` signs at most once more, only when an x402 `onPaymentResponse` hook reports a recovered result (a corrective 402 for cumulative batch-settlement vouchers, which replaces a rejected voucher rather than paying twice); a custom hook returning a recovered result therefore makes the client sign once more and must only do so for cumulative-voucher schemes.

With `maxRetries` > 0, the SDK also retries errors thrown by the payment fetch, for example a timeout or network error on the paid request.

## License

Licensed under the MIT License ([LICENSE](LICENSE) or <https://opensource.org/licenses/MIT>).

Unless you explicitly state otherwise, any contribution intentionally submitted for inclusion in this project shall be licensed as above, without any additional terms or conditions.

---

<div align="center">

A **[QuantX](https://qntx.org)** open-source project.

<a href="https://qntx.org"><img alt="QuantX" width="369" src="https://raw.githubusercontent.com/qntx/.github/main/profile/qntx.svg" /></a>

Code is law. We write both.

</div>
