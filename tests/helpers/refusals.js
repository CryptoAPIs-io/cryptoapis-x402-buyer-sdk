/**
 * Shared buyer `/authorize` refusal bodies, reused across the authorizeClient, agentTool, mcp
 * and a2a test files so the wire fixture and its message text live in one place.
 *
 * Not a `*.test.js` file — `node --test "tests/**\/*.test.js"` ignores it.
 */

/* eslint-disable camelcase -- wire field names, as the buyer service sends them */
/** A refusal body for an insufficient Crypto Balance. */
const INSUFFICIENT_CRYPTO_BALANCE_REFUSAL = {
    authorized: false,
    reason: 'insufficient_crypto_balance',
    available_usd: '0.01',
    held_usd: '0.00',
    fee_usd: '0.05',
    message: 'Your Crypto Balance cannot cover the x402 buyer fee of 0.05 USD. Top up your Crypto Balance to continue.'
};

/** A refusal body for a testnet daily payment limit. */
const TESTNET_DAILY_LIMIT_REFUSAL = {
    authorized: false,
    reason: 'testnet_daily_limit_reached',
    limit: '20',
    message: 'You have reached the free testnet payment limit of 20 per day. Retry after UTC midnight, or use mainnet.'
};

/** A refusal body for an unreadable Crypto Balance. */
const CRYPTO_BALANCE_UNAVAILABLE_REFUSAL = {
    authorized: false,
    reason: 'crypto_balance_unavailable',
    message: 'Your Crypto Balance could not be read. Retry later.'
};
/* eslint-enable camelcase */

export {
    INSUFFICIENT_CRYPTO_BALANCE_REFUSAL, TESTNET_DAILY_LIMIT_REFUSAL, CRYPTO_BALANCE_UNAVAILABLE_REFUSAL
};
