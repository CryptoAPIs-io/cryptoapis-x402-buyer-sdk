/**
 * The framework-NEUTRAL agent tool: a single `x402_pay` capability an AI agent can
 * call to fetch a (possibly paywalled) URL, auto-paying an HTTP 402 with x402.
 *
 * This is the shared core the framework adapters (LangChain, Vercel AI SDK,
 * OpenAI/function-calling, MCP) wrap — it has **zero framework dependencies**. Each
 * adapter maps the JSON-Schema `parameters` + `execute` here into that framework's
 * tool shape.
 *
 * Non-custodial: you pass a `signer` (see `createX402Fetch`); keys never enter the SDK.
 */

import { createX402Fetch } from './x402Fetch.js';

/**
 * Decode the settlement receipt from a response: `PAYMENT-RESPONSE` (v2) first,
 * `X-PAYMENT-RESPONSE` (v1) as the fallback. A malformed value yields null rather than
 * throwing — a merchant's broken header must not turn a paid fetch into an exception.
 * (Mirrors decodePaymentRequired in paymentPayload.js, kept local: this story's src diff
 * is confined to this file.)
 *
 * @param {Object} res the fetch Response
 * @return {(Object|null)} the decoded SettlementResponse, or null when absent/malformed
 */
function readSettlement(res) {
    for (const name of ['payment-response', 'x-payment-response']) {
        const v = res.headers?.get?.(name);
        if (typeof v === 'string' && v.length > 0) {
            try {
                const decoded = JSON.parse(Buffer.from(v, 'base64').toString('utf8'));
                if (typeof decoded === 'object' && decoded !== null) {
                    return decoded;
                }
            } catch {
                // fall through to the next header / null
            }
        }
    }
    return null;
}

/** The tool's JSON Schema (portable — LangChain/AI-SDK/OpenAI all accept this shape). */
const X402_PAY_PARAMETERS = {
    type: 'object',
    properties: {
        url: {
            type: 'string',
            description: 'The URL to fetch. If it responds 402 Payment Required, it is paid automatically.'
        },
        method: {
            type: 'string',
            enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
            description: 'HTTP method (default GET)'
        },
        body: {
            type: 'string',
            description: 'Optional request body (string)'
        },
    },
    required: ['url'],
    additionalProperties: false,
};

const X402_PAY_DESCRIPTION =
    'Fetch an HTTP resource, automatically paying with x402 if it returns 402 Payment Required. ' +
    'Use this whenever an API/URL requires a micropayment to access. Returns the response status and body ' +
    '(and payment settlement info when a payment was made). Payments are signed locally and non-custodially.';

/**
 * Build the framework-neutral x402_pay tool bound to a buyer wallet + signer.
 *
 * @param {Object} config the createX402Fetch config ({apiKey, walletId, signer, allowedNetworks?, baseUrl?})
 * @return {{name: string, description: string, parameters: Object, execute: Function}} the neutral tool
 */
function createPayTool(config) {
    const fetch402 = createX402Fetch(config);

    /**
     * Execute one paid fetch.
     *
     * @param {{url: string, method?: string, body?: string}} args the call args
     * @return {Promise<{status: number, paid: boolean, body: string, settlement?: Object}>} the result
     * @throws {Error} when the buyer service refuses the payment (e.g. an insufficient Crypto
     *   Balance or a testnet daily limit) — the agent sees the service's own `message` (with its
     *   amounts) together with the `reason` code, never the reason alone; nothing is signed first
     */
    async function execute({ url, method, body }) {
        const init = {
            method: method ?? 'GET',
            ...(body != null ? { body } : {})
        };
        let res;
        try {
            res = await fetch402(url, init);
        } catch (err) {
            if (err?.code !== 'authorize_refused' || err.message.includes(String(err.reason))) {
                throw err;
            }
            const withReason = new Error(`${err.message} (reason: ${err.reason})`, { cause: err });
            for (const field of ['code', 'reason', 'detail', 'status']) {
                if (err[field] !== undefined) {
                    withReason[field] = err[field];
                }
            }
            throw withReason;
        }
        const settlement = readSettlement(res);
        return {
            status: res.status,
            paid: settlement !== null && settlement.success !== false,
            body: await res.text(),
            ...(settlement !== null ? { settlement: settlement } : {}),
        };
    }

    return {
        name: 'x402_pay',
        description: X402_PAY_DESCRIPTION,
        parameters: X402_PAY_PARAMETERS,
        execute: execute,
    };
}

export {
    createPayTool, X402_PAY_PARAMETERS, X402_PAY_DESCRIPTION
};
