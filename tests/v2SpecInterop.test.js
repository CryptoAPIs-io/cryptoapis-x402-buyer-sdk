/**
 * Third-party spec interop: drives the SDK against the x402 v2 spec's OWN wire bytes
 * (coinbase/x402 specs/transports-v2/http.md), not a hand-written challenge. A fixture
 * built from our own encoder could never catch an encoding mismatch with a real merchant —
 * these bytes are copied verbatim; see tests/fixtures/x402-v2-http-spec.json.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    createMerchantDouble, createTestFetch, unb64
} from './helpers/merchantDouble.js';

const fixture = JSON.parse(
    readFileSync(new URL('./fixtures/x402-v2-http-spec.json', import.meta.url), 'utf8')
);

const specChallenge = unb64(fixture.headers.paymentRequired);
const specPayload = unb64(fixture.headers.paymentSignature);

test("pays the x402 spec's own 402 (verbatim PAYMENT-REQUIRED bytes)", async () => {
    const { fetchImpl, seen } = createMerchantDouble({
        shape: 'v2-only',
        challengeHeader: fixture.headers.paymentRequired,
        paidHeaders: { 'payment-response': fixture.headers.paymentResponseSuccess },
        authorizeResponse: {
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
                message: specPayload.payload.authorization,
            },
        },
    });
    const x402Fetch = createTestFetch({
        fetchImpl,
        signature: specPayload.payload.signature,
    });

    const response = await x402Fetch('https://api.example.com/premium-data');

    assert.equal(response.status, 200);
    assert.equal(seen.merchantCalls, 2, 'must retry exactly once');
    assert.equal(seen.credentialHeaderUsed, 'payment-signature');

    const credential = unb64(seen.credential);
    assert.deepEqual(credential.accepted, specChallenge.accepts[0]);
    assert.equal(credential.x402Version, 2);

    // Every top-level key of the spec's PAYMENT-SIGNATURE except the ones v2 marks Optional
    // for PaymentPayload (resource, extensions) must be present on our credential.
    const optional = new Set(['resource', 'extensions']);
    for (const key of Object.keys(specPayload)) {
        if (optional.has(key)) {
            continue;
        }
        assert.ok(key in credential, `credential is missing required key "${key}"`);
    }
    assert.equal(typeof credential.accepted, 'object');
    assert.equal(typeof credential.payload, 'object');
    assert.deepEqual(
        Object.keys(credential.payload).sort(),
        Object.keys(specPayload.payload).sort()
    );
    assert.deepEqual(credential.payload, specPayload.payload);

    // The requirement must reach /authorize unmangled.
    assert.deepEqual(seen.authorizeBody.paymentRequirements, specChallenge.accepts[0]);
});

test('the fixture records its third-party source', () => {
    assert.equal(fixture.source.repo, 'https://github.com/coinbase/x402');
    assert.equal(fixture.source.path, 'specs/transports-v2/http.md');
    assert.equal(fixture.source.commit, 'aeef1bff6694099922c8df5b6e943b894433718b');
    assert.ok(Array.isArray(fixture.source.sections) && fixture.source.sections.length > 0);

    for (const value of Object.values(fixture.headers)) {
        assert.equal(typeof value, 'string');
        assert.ok(value.length > 0);
        assert.doesNotThrow(() => unb64(value));
    }
});
