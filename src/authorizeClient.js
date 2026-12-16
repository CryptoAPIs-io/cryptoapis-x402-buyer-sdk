/**
 * HTTP client to the CryptoAPIs x402 BUYER service (`ai.cryptoapis.io/x402/buyer/*`).
 *
 * The buyer service's `/authorize` takes a merchant's PaymentRequirements + the
 * target agent wallet and returns the family-specific **signing artifact** the client
 * signs LOCALLY (`{ scheme, signing }`). This service NEVER signs — non-custodial.
 * Requires the buyer's CryptoAPIs `x-api-key` with the x402 product enabled.
 */

/** The production buyer base URL. @type {string} */
const DEFAULT_BASE_URL = 'https://ai.cryptoapis.io/x402/buyer';

/**
 * An error thrown by `authorize`: a non-2xx transport/auth failure (`status`, and, for a JSON
 * body, `reason` and `detail`) or a policy refusal (`code: 'authorize_refused'`, `reason`, and
 * `detail` with whichever of `available_usd`/`held_usd`/`fee_usd`/`limit` the service sent).
 *
 * @typedef {Error & {
 *   code?: 'authorize_refused',
 *   status?: number,
 *   reason?: string,
 *   detail?: ({available_usd?: string, held_usd?: string, fee_usd?: string, limit?: (string|number)}|string)
 * }} AuthorizeError
 */

/**
 * Create a buyer-service client bound to an API key.
 *
 * @param {Object} params inputs
 * @param {string} params.apiKey the buyer's CryptoAPIs API key (x402 product enabled)
 * @param {string} [params.baseUrl] override the buyer base URL (QA/local)
 * @param {Function} [params.fetchImpl] fetch implementation (injectable for tests)
 * @return {{authorize: ((params: {paymentRequirements: Object, walletId: string, resource?: (string|Object)}) => Promise<{scheme: string, signing: Object}>)}} the client
 */
function createAuthorizeClient({ apiKey, baseUrl = DEFAULT_BASE_URL, fetchImpl } = {}) {
    if (!apiKey) {
        throw new Error('createAuthorizeClient: apiKey is required');
    }
    const doFetch = fetchImpl ?? globalThis.fetch;
    const root = baseUrl.replace(/\/$/, '');

    return {
        /**
         * Get the signing artifact for a payment against a wallet.
         *
         * @param {Object} params inputs
         * @param {Object} params.paymentRequirements the merchant's PaymentRequirements (from the 402)
         * @param {string} params.walletId the agent wallet id to pay from
         * @param {(string|Object)} [params.resource] the resource being paid for — the URL the
         *   client requested (or a v2 `{url}` ResourceInfo). x402 v2 carries NO resource inside
         *   PaymentRequirements, so without it the service cannot check the wallet's
         *   `allowedDomains` and refuses `domain_not_allowed`.
         * @return {Promise<{scheme: string, signing: Object}>} the wire scheme + signing artifact
         * @throws {AuthorizeError} on a non-2xx (transport/auth) response — carrying `status`, and,
         *   when the body is JSON, `reason` (its `error`/`reason`) and `detail` (its `message`) — or
         *   when the service refuses the payment (`{authorized:false}` — Crypto Balance, testnet
         *   daily limit, budget, allowlist, wallet); the refusal carries `code: 'authorize_refused'`,
         *   the service's `reason`, its `message` (falling back to a generic one), and `detail` with
         *   whichever of `available_usd`/`held_usd`/`fee_usd`/`limit` the service sent
         */
        async authorize({ paymentRequirements, walletId, resource }) {
            const res = await doFetch(`${root}/authorize`, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'x-api-key': apiKey,
                },
                body: JSON.stringify({
                    paymentRequirements: paymentRequirements,
                    walletId: walletId,
                    ...(resource ? { resource: resource } : {}),
                }),
            });
            if (!res.ok) {
                const text = await res.text().catch(() => '');
                const transportError = new Error(`buyer /authorize failed: ${res.status} ${text}`.trim());
                transportError.status = res.status;
                try {
                    const parsed = JSON.parse(text);
                    const reason = parsed?.error ?? parsed?.reason;
                    if (reason !== undefined) {
                        transportError.reason = reason;
                    }
                    if (parsed?.message !== undefined) {
                        transportError.detail = parsed.message;
                    }
                } catch {
                    // Not JSON — status alone is all we can add.
                }
                throw transportError;
            }
            const body = await res.json();
            // A policy refusal is a 200 `{authorized:false, reason}`, not a non-2xx. Surface it
            // as-is: carrying on would hand the signer an undefined scheme and bury the real
            // reason under a misleading "family not supported" error.
            if (body?.authorized === false) {
                const refusal = new Error(body.message ?? `buyer /authorize refused: ${body.reason ?? 'unknown'}`);
                refusal.code = 'authorize_refused';
                refusal.reason = body.reason;
                const detail = {};
                for (const field of ['available_usd', 'held_usd', 'fee_usd', 'limit']) {
                    if (body[field] !== undefined) {
                        detail[field] = body[field];
                    }
                }
                if (Object.keys(detail).length > 0) {
                    refusal.detail = detail;
                }
                throw refusal;
            }
            // The buyer service returns the artifact-to-sign as `signingPayload`; expose it to the
            // rest of the SDK under the internal `signing` name (older builds used `signing`, so we
            // accept either for forward/backward resilience). See buyer authorizeService.
            return {
                ...body,
                signing: body.signingPayload ?? body.signing,
            };
        },
    };
}

export {
    createAuthorizeClient, DEFAULT_BASE_URL
};
