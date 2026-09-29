/**
 * Shared test doubles for the x402 v2/v1 HTTP transport: base64 helpers, a Response-like
 * double, and ONE merchant-double factory parameterised by wire "shape" (`v2-only`,
 * `v1-only`, `dual`). Each shape reads ONLY its own credential header — that is the whole
 * point: it lets a mutation to `src/x402Fetch.js` (dropping a retry header) turn the
 * matching shape's test red instead of passing vacuously.
 *
 * Not a `*.test.js` file — `node --test "tests/**\/*.test.js"` ignores it.
 */

import { createX402Fetch } from '../../src/x402Fetch.js';

/**
 * Base64-encode an object as a header value.
 *
 * @param {Object} obj the object to encode
 * @return {string} the base64 header value
 */
function b64(obj) {
    return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
}

/**
 * Decode a base64 header value.
 *
 * @param {string} v the base64 header value
 * @return {Object} the decoded object
 */
function unb64(v) {
    return JSON.parse(Buffer.from(v, 'base64').toString('utf8'));
}

/**
 * A Response-like double with real headers, matching the shape `fetch` returns.
 *
 * @param {Object} [params] inputs
 * @param {number} [params.status] the HTTP status (default 200)
 * @param {Object} [params.body] the JSON body (default `{}`)
 * @param {Object<string, string>} [params.headers] response headers (case-insensitive)
 * @param {boolean} [params.json] whether `.json()` succeeds (default true); false models a
 *   merchant that sends a non-JSON (or absent) body
 * @return {Object} the Response double
 */
function resp({
    status = 200, body = {}, headers = {}, json = true
} = {}) {
    const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    return {
        status,
        ok: status >= 200 && status < 300,
        headers: { get: (k) => h.get(String(k).toLowerCase()) ?? null },
        clone() { return this; },
        async json() {
            if (!json) {
                throw new Error('not json');
            }
            return body;
        },
        async text() { return JSON.stringify(body); },
    };
}

/** The default buyer `/authorize` response (`signingPayload` — the current field name). */
const DEFAULT_AUTHORIZE = {
    authorized: true,
    scheme: 'eip712',
    signingPayload: {
        domain: {},
        types: {
            TransferWithAuthorization: [{
                name: 'from',
                type: 'address'
            }]
        },
        primaryType: 'TransferWithAuthorization',
        message: {
            from: '0xB',
            to: '0xM',
            value: '10000',
            validAfter: '0',
            validBefore: '999',
            nonce: '0x11',
        },
    },
};

/**
 * Per-shape wiring: where the challenge lives, which credential header(s) are honoured, and
 * which receipt header(s) come back. One table — no per-shape branches duplicated below.
 * @type {Object<string, {credentialHeaders: Array<string>, receiptHeaders: Array<string>, challengeInHeader: boolean, challengeInBody: boolean}>}
 */
const SHAPES = {
    'v2-only': {
        credentialHeaders: ['payment-signature'],
        receiptHeaders: ['payment-response'],
        challengeInHeader: true,
        challengeInBody: false,
    },
    'v1-only': {
        credentialHeaders: ['x-payment'],
        receiptHeaders: ['x-payment-response'],
        challengeInHeader: false,
        challengeInBody: true,
    },
    'dual': {
        credentialHeaders: ['payment-signature', 'x-payment'],
        receiptHeaders: ['payment-response', 'x-payment-response'],
        challengeInHeader: true,
        challengeInBody: true,
    },
};

/**
 * Create an `x402Fetch` bound to a test `fetchImpl` + a fixed signature.
 *
 * @param {Object} params inputs
 * @param {Function} params.fetchImpl the fetch double to drive the flow through
 * @param {string} [params.signature] the signature the stub signer returns
 * @param {Object} [params.overrides] any other `createX402Fetch` options (e.g. `allowedNetworks`)
 * @return {Function} the `x402Fetch(url, init)` function
 */
function createTestFetch({ fetchImpl, signature = '0xsig', ...overrides }) {
    return createX402Fetch({
        apiKey: 'K',
        walletId: 'w1',
        signer: { signTypedData: async () => signature },
        fetchImpl: fetchImpl,
        ...overrides,
    });
}

/**
 * Case-insensitively read a header value out of a plain headers object.
 *
 * @param {Object} headers a plain `{name: value}` headers map
 * @param {string} name the header name to look up
 * @return {(string|undefined)} the header value, or undefined when absent
 */
function lookupHeader(headers, name) {
    if (!headers) {
        return undefined;
    }
    const entry = Object.entries(headers).find(([k]) => k.toLowerCase() === name.toLowerCase());
    return entry ? entry[1] : undefined;
}

/**
 * Create a merchant double for one x402 wire shape. It answers `/authorize` calls (routed
 * to the same `fetchImpl`, per `createX402Fetch`'s single `doFetch`) and otherwise plays the
 * merchant: 402 with the shape's challenge form until it sees a credential on one of the
 * shape's own header names, then 200 with the shape's receipt header(s).
 *
 * @param {Object} params inputs
 * @param {string} params.shape one of `'v2-only' | 'v1-only' | 'dual'`
 * @param {Object} [params.challenge] the PaymentRequired challenge object to offer
 * @param {string} [params.challengeHeader] a raw `PAYMENT-REQUIRED` value to send verbatim
 *   instead of `b64(challenge)` — lets a test drive a third-party fixture's exact bytes
 * @param {Object} [params.receipt] the settlement object to encode into the receipt header(s)
 * @param {number} [params.paidStatus] override the post-payment status (default 200)
 * @param {Object} [params.paidBody] override the post-payment body (default `{data:'premium'}`)
 * @param {Object<string, string>} [params.paidHeaders] override the post-payment headers entirely
 *   (default: this shape's receipt header(s) set to `b64(receipt)`)
 * @param {Object} [params.authorizeResponse] override the `/authorize` response body
 * @return {{fetchImpl: Function, seen: Object}} the fetch double plus what it observed
 */
function createMerchantDouble({
    shape, challenge, challengeHeader, receipt, paidStatus, paidBody, paidHeaders, authorizeResponse,
} = {}) {
    const cfg = SHAPES[shape];
    if (!cfg) {
        throw new Error(`createMerchantDouble: unknown shape "${shape}"`);
    }
    const seen = {
        authorizeBody: null,
        merchantCalls: 0,
        unpaidCalls: 0,
        credential: null,
        credentialHeaderUsed: null,
        retryHeaders: null,
    };

    /**
     * Build this shape's 402 (challenge in its own place(s), missing elsewhere).
     *
     * @return {Object} the 402 Response double
     */
    function unpaidResponse() {
        const headers = cfg.challengeInHeader ? { 'payment-required': challengeHeader ?? b64(challenge) } : {};
        const body = cfg.challengeInBody ? challenge : {};
        return resp({
            status: 402,
            body: body,
            headers: headers,
            json: true
        });
    }

    /**
     * Build this shape's post-payment response (receipt on its own header(s)).
     *
     * @return {Object} the 200 Response double
     */
    function paidResponse() {
        const defaultReceiptHeaders = Object.fromEntries(
            cfg.receiptHeaders.map((name) => [name, b64(receipt ?? { success: true })])
        );
        return resp({
            status: paidStatus ?? 200,
            body: paidBody ?? { data: 'premium' },
            headers: paidHeaders ?? defaultReceiptHeaders,
        });
    }

    const fetchImpl = async (url, init) => {
        if (String(url).includes('/authorize')) {
            seen.authorizeBody = JSON.parse(init.body);
            return resp({ body: authorizeResponse ?? DEFAULT_AUTHORIZE });
        }
        seen.merchantCalls += 1;
        let credentialHeaderUsed = null;
        let credentialValue;
        for (const name of cfg.credentialHeaders) {
            const v = lookupHeader(init?.headers, name);
            if (v) {
                credentialHeaderUsed = name;
                credentialValue = v;
                break;
            }
        }
        if (!credentialValue) {
            seen.unpaidCalls += 1;
            return unpaidResponse();
        }
        seen.credential = credentialValue;
        seen.credentialHeaderUsed = credentialHeaderUsed;
        seen.retryHeaders = init.headers;
        return paidResponse();
    };

    return {
        fetchImpl,
        seen
    };
}

export {
    b64, unb64, resp, createTestFetch, createMerchantDouble
};
