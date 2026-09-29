/**
 * The three x402 merchant wire shapes, all built from the ONE `createMerchantDouble`
 * factory — v2-only (`PAYMENT-REQUIRED` + `payment-signature` only), v1-only (body
 * challenge + `x-payment` only), and dual (both). Each double reads ONLY its own
 * credential header, so a mutation to `src/x402Fetch.js` that drops a retry header turns
 * the matching shape's test red instead of passing vacuously.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    createMerchantDouble, createTestFetch, b64
} from './helpers/merchantDouble.js';

const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const challenge = {
    x402Version: 2,
    resource: { url: 'https://api/x' },
    accepts: [{
        scheme: 'exact',
        network: 'eip155:8453',
        amount: '10000',
        asset: USDC,
        payTo: '0xMerchant',
        maxTimeoutSeconds: 300,
        extra: {},
    }],
    error: 'payment required',
};
const receipt = {
    success: true,
    transaction: '0xdead',
    network: 'eip155:8453'
};

test('pays a v2-only merchant (PAYMENT-SIGNATURE only)', async () => {
    const { fetchImpl, seen } = createMerchantDouble({
        shape: 'v2-only',
        challenge,
        receipt,
    });
    const x402Fetch = createTestFetch({ fetchImpl });

    const response = await x402Fetch('https://api/x');

    assert.equal(response.status, 200);
    assert.equal(seen.credentialHeaderUsed, 'payment-signature');
    assert.equal(seen.merchantCalls, 2);
    assert.equal(response.headers.get('payment-response'), b64(receipt));
});

test('pays a v1-only merchant (X-PAYMENT only)', async () => {
    const { fetchImpl, seen } = createMerchantDouble({
        shape: 'v1-only',
        challenge,
        receipt,
    });
    const x402Fetch = createTestFetch({ fetchImpl });

    const response = await x402Fetch('https://api/x');

    assert.equal(response.status, 200);
    assert.equal(seen.credentialHeaderUsed, 'x-payment');
    assert.equal(seen.merchantCalls, 2);
    assert.equal(response.headers.get('x-payment-response'), b64(receipt));
});

test('pays a dual merchant and sends both credential headers with the same value', async () => {
    const { fetchImpl, seen } = createMerchantDouble({
        shape: 'dual',
        challenge,
        receipt,
    });
    const x402Fetch = createTestFetch({ fetchImpl });

    const response = await x402Fetch('https://api/x');

    assert.equal(response.status, 200);
    assert.equal(seen.retryHeaders['payment-signature'], seen.retryHeaders['x-payment']);
    assert.ok(response.headers.get('payment-response'));
    assert.ok(response.headers.get('x-payment-response'));
});

test('each double answers 402 when ITS credential header is absent', async () => {
    const v2Only = createMerchantDouble({
        shape: 'v2-only',
        challenge,
        receipt
    });
    const noHeaders = await v2Only.fetchImpl('https://api/x', { headers: {} });
    assert.equal(noHeaders.status, 402);
    const wrongHeader = await v2Only.fetchImpl('https://api/x', { headers: { 'x-payment': 'anything' } });
    assert.equal(wrongHeader.status, 402);

    const v1Only = createMerchantDouble({
        shape: 'v1-only',
        challenge,
        receipt
    });
    const noHeaders2 = await v1Only.fetchImpl('https://api/x', { headers: {} });
    assert.equal(noHeaders2.status, 402);
    const wrongHeader2 = await v1Only.fetchImpl('https://api/x', { headers: { 'payment-signature': 'anything' } });
    assert.equal(wrongHeader2.status, 402);
});
