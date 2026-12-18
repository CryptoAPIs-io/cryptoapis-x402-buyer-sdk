/**
 * Tests for the buyer `/authorize` client: refusal shapes (Crypto Balance, testnet daily
 * limit, policy reasons) and non-2xx transport/auth errors. `node --test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAuthorizeClient } from '../src/authorizeClient.js';
import {
    INSUFFICIENT_CRYPTO_BALANCE_REFUSAL, TESTNET_DAILY_LIMIT_REFUSAL, CRYPTO_BALANCE_UNAVAILABLE_REFUSAL
} from './helpers/refusals.js';

const reqs = {
    scheme: 'exact',
    network: 'eip155:8453',
    amount: '10000',
    asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    payTo: '0xMerchant',
    maxTimeoutSeconds: 300,
    extra: {}
};

/** A Response-like double. */
function resp({ status = 200, body = {}, text } = {}) {
    const bodyText = text ?? (typeof body === 'string' ? body : JSON.stringify(body));
    return {
        status,
        ok: status >= 200 && status < 300,
        async json() { return body; },
        async text() { return bodyText; },
    };
}

/**
 * Build a client whose `/authorize` answers with the given response, once.
 *
 * @param {Object} response the Response double to answer with
 * @return {{authorize: Function}} the client
 */
function clientAnswering(response) {
    return createAuthorizeClient({
        apiKey: 'K',
        fetchImpl: async () => response,
    });
}

test('insufficient_crypto_balance refusal: code, reason, service message, detail amounts', async () => {
    const client = clientAnswering(resp({
        status: 200,
        body: INSUFFICIENT_CRYPTO_BALANCE_REFUSAL
    }));

    await assert.rejects(client.authorize({
        paymentRequirements: reqs,
        walletId: 'w1'
    }), (err) => {
        assert.equal(err.code, 'authorize_refused');
        assert.equal(err.reason, 'insufficient_crypto_balance');
        assert.equal(err.message, 'Your Crypto Balance cannot cover the x402 buyer fee of 0.05 USD. Top up your Crypto Balance to continue.');
        /* eslint-disable camelcase -- wire field names, as the buyer service sends them */
        assert.deepEqual(err.detail, {
            available_usd: '0.01',
            held_usd: '0.00',
            fee_usd: '0.05'
        });
        /* eslint-enable camelcase */
        return true;
    });
});

test('testnet_daily_limit_reached refusal: detail.limit', async () => {
    const client = clientAnswering(resp({
        status: 200,
        body: TESTNET_DAILY_LIMIT_REFUSAL
    }));

    await assert.rejects(client.authorize({
        paymentRequirements: reqs,
        walletId: 'w1'
    }), (err) => {
        assert.equal(err.reason, 'testnet_daily_limit_reached');
        assert.deepEqual(err.detail, { limit: '20' });
        return true;
    });
});

test('crypto_balance_unavailable refusal: no detail', async () => {
    const client = clientAnswering(resp({
        status: 200,
        body: CRYPTO_BALANCE_UNAVAILABLE_REFUSAL
    }));

    await assert.rejects(client.authorize({
        paymentRequirements: reqs,
        walletId: 'w1'
    }), (err) => {
        assert.equal(err.reason, 'crypto_balance_unavailable');
        assert.equal(err.detail, undefined);
        return true;
    });
});

test('a refusal without a message falls back to \'buyer /authorize refused: <reason>\'', async () => {
    const client = clientAnswering(resp({
        status: 200,
        body: {
            authorized: false,
            reason: 'domain_not_allowed'
        }
    }));

    await assert.rejects(client.authorize({
        paymentRequirements: reqs,
        walletId: 'w1'
    }), (err) => {
        assert.equal(err.code, 'authorize_refused');
        assert.equal(err.reason, 'domain_not_allowed');
        assert.equal(err.message, 'buyer /authorize refused: domain_not_allowed');
        assert.equal(err.detail, undefined);
        return true;
    });
});

test('a 403 JSON body throws with status, reason and detail', async () => {
    const client = clientAnswering(resp({
        status: 403,
        body: {
            error: 'forbidden',
            message: 'the API key is not enabled for the x402 product'
        }
    }));

    await assert.rejects(client.authorize({
        paymentRequirements: reqs,
        walletId: 'w1'
    }), (err) => {
        assert.equal(err.status, 403);
        assert.equal(err.reason, 'forbidden');
        assert.equal(err.detail, 'the API key is not enabled for the x402 product');
        return true;
    });
});

test('a 401 JSON body with a `reason` field (no `error`) throws with status, reason and detail', async () => {
    const client = clientAnswering(resp({
        status: 401,
        body: {
            reason: 'invalid_api_key',
            message: 'the API key is not recognized'
        }
    }));

    await assert.rejects(client.authorize({
        paymentRequirements: reqs,
        walletId: 'w1'
    }), (err) => {
        assert.equal(err.status, 401);
        assert.equal(err.reason, 'invalid_api_key');
        assert.equal(err.detail, 'the API key is not recognized');
        return true;
    });
});

test('a non-JSON 500 body throws with status only', async () => {
    const client = clientAnswering(resp({
        status: 500,
        text: 'internal server error'
    }));

    await assert.rejects(client.authorize({
        paymentRequirements: reqs,
        walletId: 'w1'
    }), (err) => {
        assert.equal(err.status, 500);
        assert.equal(err.reason, undefined);
        assert.equal(err.detail, undefined);
        return true;
    });
});
