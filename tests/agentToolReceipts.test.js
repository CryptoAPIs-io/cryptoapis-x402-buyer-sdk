/**
 * createPayTool receipt handling: the spec's own success/failure PAYMENT-RESPONSE
 * examples, the v1 X-PAYMENT-RESPONSE fallback, precedence when both are present, and a
 * malformed receipt header — each driven through a real 402→authorize→sign→retry cycle
 * via the shared merchant double, not a hand-rolled response. `node --test`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPayTool } from '../src/agentTool.js';
import { createMerchantDouble } from './helpers/merchantDouble.js';

const fixture = JSON.parse(
    readFileSync(new URL('./fixtures/x402-v2-http-spec.json', import.meta.url), 'utf8')
);

const specChallenge = JSON.parse(Buffer.from(fixture.headers.paymentRequired, 'base64').toString('utf8'));
const specPayload = JSON.parse(Buffer.from(fixture.headers.paymentSignature, 'base64').toString('utf8'));
const specReceiptSuccess = JSON.parse(Buffer.from(fixture.headers.paymentResponseSuccess, 'base64').toString('utf8'));
const specReceiptFailure = JSON.parse(Buffer.from(fixture.headers.paymentResponseFailure, 'base64').toString('utf8'));

/**
 * Build a createPayTool config wired to a merchant double's fetchImpl.
 *
 * @param {Function} fetchImpl the merchant double's fetch
 * @param {string} [signature] the signature the stub signer returns
 * @return {Object} the createPayTool config
 */
function config(fetchImpl, signature = '0xsig') {
    return {
        apiKey: 'K',
        walletId: 'w1',
        signer: { signTypedData: async () => signature },
        fetchImpl: fetchImpl,
    };
}

test('createPayTool.execute: the spec PAYMENT-RESPONSE success example -> paid true, transaction matches', async () => {
    const { fetchImpl } = createMerchantDouble({
        shape: 'v2-only',
        challengeHeader: fixture.headers.paymentRequired,
        authorizeResponse: {
            authorized: true,
            scheme: 'eip712',
            signingPayload: {
                domain: {},
                types: {},
                primaryType: 'TransferWithAuthorization',
                message: specPayload.payload.authorization,
            },
        },
        paidHeaders: { 'payment-response': fixture.headers.paymentResponseSuccess },
    });
    const t = createPayTool(config(fetchImpl, specPayload.payload.signature));
    const r = await t.execute({ url: 'https://api.example.com/premium-data' });
    assert.equal(r.paid, true);
    assert.equal(r.settlement.transaction, specReceiptSuccess.transaction);
});

test('createPayTool.execute: an x-payment-response-only receipt -> paid true', async () => {
    const { fetchImpl } = createMerchantDouble({
        shape: 'v1-only',
        challenge: specChallenge,
        receipt: { transaction: '0xtx-v1' },
    });
    const t = createPayTool(config(fetchImpl));
    const r = await t.execute({ url: 'https://api.example.com/premium-data' });
    assert.equal(r.paid, true);
    assert.equal(r.settlement.transaction, '0xtx-v1');
});

test('createPayTool.execute: both receipt headers present -> payment-response wins', async () => {
    const { fetchImpl } = createMerchantDouble({
        shape: 'dual',
        challenge: specChallenge,
        paidHeaders: {
            'payment-response': Buffer.from(JSON.stringify({ transaction: 'from-v2' })).toString('base64'),
            'x-payment-response': Buffer.from(JSON.stringify({ transaction: 'from-v1' })).toString('base64'),
        },
    });
    const t = createPayTool(config(fetchImpl));
    const r = await t.execute({ url: 'https://api.example.com/premium-data' });
    assert.equal(r.paid, true);
    assert.equal(r.settlement.transaction, 'from-v2');
});

test('createPayTool.execute: the spec FAILURE example -> paid false, errorReason surfaced', async () => {
    const { fetchImpl } = createMerchantDouble({
        shape: 'v2-only',
        challenge: specChallenge,
        paidStatus: 402,
        paidBody: {},
        paidHeaders: { 'payment-response': fixture.headers.paymentResponseFailure },
    });
    const t = createPayTool(config(fetchImpl));
    const r = await t.execute({ url: 'https://api.example.com/premium-data' });
    assert.equal(r.status, 402);
    assert.equal(r.paid, false);
    assert.equal(r.settlement.errorReason, specReceiptFailure.errorReason);
    assert.equal(r.settlement.errorReason, 'insufficient_funds');
});

test('createPayTool.execute: a malformed receipt header -> resolves (does not throw), paid false, no settlement', async () => {
    const { fetchImpl } = createMerchantDouble({
        shape: 'v2-only',
        challenge: specChallenge,
        paidHeaders: { 'payment-response': '!!not base64 json!!' },
    });
    const t = createPayTool(config(fetchImpl));
    await assert.doesNotReject(async () => {
        const r = await t.execute({ url: 'https://api.example.com/premium-data' });
        assert.equal(r.paid, false);
        assert.equal(r.settlement, undefined);
    });
});
