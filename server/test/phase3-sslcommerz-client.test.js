import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import request from 'supertest';

import {
  SSLCOMMERZ_ENDPOINTS,
  SSLCOMMERZ_SANDBOX_BASE_URL,
  assertSafeGatewayUrl,
  assertSandboxCredentials,
  assertTransactionId,
  assertValId,
  buildCallbackUrls,
  buildSandboxUrl,
  buildTransactionId,
  resolveSslcommerzTimeout,
  verifyIpnSignature,
} from '../src/config/sslcommerz.js';
import { createSslcommerzClient } from '../src/services/sslcommerz.service.js';
import { ApiError } from '../src/utils/apiError.js';
import { errorHandler } from '../src/middleware/error.js';

const STORE_ID = 'sandbox_test_store';
const STORE_PASSWORD = 'sandbox_test_password_!@#';
const GATEWAY_PAGE_URL = `${SSLCOMMERZ_SANDBOX_BASE_URL}/gwprocess/v4/gateway.php?sessionkey=ABC123`;

const sandboxEnv = Object.freeze({
  sslcommerzStoreId: STORE_ID,
  sslcommerzStorePassword: STORE_PASSWORD,
  sslcommerzIsLive: false,
  sslcommerzTimeoutMs: 2500,
  backendUrl: 'https://staging.hireflow.test',
  frontendUrl: 'https://hireflow.test',
  nodeEnv: 'production',
});

function makeFetchImpl(responseBody, { status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => (typeof responseBody === 'string' ? responseBody : JSON.stringify(responseBody)),
    };
  };
  return { fetchImpl, calls };
}

function captureConsoleErrors(fn) {
  const original = console.error;
  const messages = [];
  console.error = (...args) => messages.push(args.map(String).join(' '));
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      console.error = original;
    })
    .then((result) => ({ result, messages }));
}

function buildSignedPayload(overrides = {}) {
  const payload = {
    tran_id: 'HF_test_transaction_01',
    val_id: 'VAL_TEST_12345',
    amount: '999.00',
    currency_amount: '999.00',
    currency_type: 'BDT',
    status: 'VALID',
    bank_tran_id: 'BANK_TXN_001',
    risk_level: '0',
    ...overrides,
  };
  const verifyKey = Object.keys(payload).join(',');
  const md5Password = crypto.createHash('md5').update(STORE_PASSWORD, 'utf8').digest('hex');
  const sha256Password = crypto.createHash('sha256').update(STORE_PASSWORD, 'utf8').digest('hex');
  const sorted = [...Object.keys(payload), 'store_passwd'].sort();
  const buildSignString = (passwordHash) =>
    sorted.map((key) => `${key}=${key === 'store_passwd' ? passwordHash : payload[key]}`).join('&');
  payload.verify_key = verifyKey;
  payload.verify_sign = crypto.createHash('md5').update(buildSignString(md5Password), 'utf8').digest('hex');
  payload.verify_sign_sha2 = crypto
    .createHash('sha256')
    .update(buildSignString(sha256Password), 'utf8')
    .digest('hex');
  return payload;
}

let originalFetch;

before(() => {
  // Fails loudly if any test path attempts a real network request.
  originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error('REAL_GATEWAY_REQUEST_BLOCKED');
  };
});

after(() => {
  globalThis.fetch = originalFetch;
});

describe('F1: SSLCommerz sandbox-only configuration', () => {
  it('hardcodes sandbox endpoints and never allows a live base URL', () => {
    assert.equal(SSLCOMMERZ_SANDBOX_BASE_URL, 'https://sandbox.sslcommerz.com');
    assert.equal(buildSandboxUrl(SSLCOMMERZ_ENDPOINTS.initiate), 'https://sandbox.sslcommerz.com/gwprocess/v4/api.php');
    assert.equal(
      buildSandboxUrl(SSLCOMMERZ_ENDPOINTS.validate),
      'https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php'
    );
    assert.equal(
      buildSandboxUrl(SSLCOMMERZ_ENDPOINTS.validateByTranId),
      'https://sandbox.sslcommerz.com/validator/api/merchantTransIDvalidationAPI.php'
    );
    assert.throws(() => buildSandboxUrl('https://securepay.sslcommerz.com/gwprocess/v4/api.php'));
  });

  it('refuses live mode and missing credentials with safe errors', () => {
    assert.deepEqual(assertSandboxCredentials(sandboxEnv), {
      storeId: STORE_ID,
      storePassword: STORE_PASSWORD,
    });
    assert.throws(
      () => assertSandboxCredentials({ ...sandboxEnv, sslcommerzIsLive: true }),
      (err) => err.statusCode === 503 && /sandbox mode is required/i.test(err.message) && !err.message.includes(STORE_ID)
    );
    assert.throws(
      () => assertSandboxCredentials({ ...sandboxEnv, sslcommerzStorePassword: '   ' }),
      (err) => err.statusCode === 503 && /not configured/i.test(err.message)
    );
  });

  it('builds bounded transaction IDs and rejects unsafe IDs', () => {
    const id = buildTransactionId({ now: new Date('2026-12-28T00:00:00Z'), randomBytes: () => Buffer.from('a1b2c3d4', 'hex') });
    assert.ok(id.length <= 30);
    assert.match(id, /^[A-Za-z0-9._-]+$/);
    assert.equal(assertTransactionId(id), id);
    assert.throws(() => assertTransactionId('a'.repeat(31)));
    assert.throws(() => assertTransactionId('bad id&secret=1'));
    assert.equal(assertValId('VAL_TEST_01'), 'VAL_TEST_01');
    assert.throws(() => assertValId(''));
  });

  it('validates backend origin, callback URLs and gateway redirect hosts', () => {
    assert.equal(resolveSslcommerzTimeout(0), 10000);
    assert.equal(resolveSslcommerzTimeout(500), 1000);
    assert.equal(resolveSslcommerzTimeout(999999), 30000);
    assert.equal(resolveSslcommerzTimeout(2500), 2500);

    const urls = buildCallbackUrls(sandboxEnv.backendUrl, sandboxEnv.nodeEnv);
    assert.deepEqual(urls, {
      successUrl: 'https://staging.hireflow.test/api/payments/sslcommerz/success',
      failUrl: 'https://staging.hireflow.test/api/payments/sslcommerz/fail',
      cancelUrl: 'https://staging.hireflow.test/api/payments/sslcommerz/cancel',
      ipnUrl: 'https://staging.hireflow.test/api/payments/sslcommerz/ipn',
    });
    assert.throws(() => buildCallbackUrls('http://staging.hireflow.test', 'production'));
    assert.throws(() => buildCallbackUrls('http://localhost:5000', 'production'));
    assert.throws(() => buildCallbackUrls('https://user:pass@staging.hireflow.test', 'production'));
    assert.equal(buildCallbackUrls('http://localhost:5000', 'development').ipnUrl,
      'http://localhost:5000/api/payments/sslcommerz/ipn');
    assert.equal(assertSafeGatewayUrl(GATEWAY_PAGE_URL), GATEWAY_PAGE_URL);
    assert.throws(() => assertSafeGatewayUrl('https://evil.example/gateway.php'));
    assert.throws(() => assertSafeGatewayUrl('http://sandbox.sslcommerz.com/gateway.php'));
    assert.throws(() => assertSafeGatewayUrl('https://user:pass@sandbox.sslcommerz.com/gateway.php'));
    assert.throws(() => assertSafeGatewayUrl('https://evil.sslcommerz.com/gateway.php'));
    assert.throws(() => assertSafeGatewayUrl('https://sandbox.sslcommerz.com.evil.example/gateway.php'));
    assert.throws(() => assertSafeGatewayUrl('https://sandbox.sslcommerz.com@evil.example/gateway.php'));
    assert.throws(() => assertSafeGatewayUrl('https://securepay.sslcommerz.com/gateway.php'));
  });
});

describe('F1: IPN signature verification', () => {
  it('matches the official SSLCommerz Python SDK IPN signature vector', () => {
    // Public sample from github.com/sslcommerz/SSLCommerz-Python (store_pass: test_testemi@ssl).
    const payload = {
      tran_id: '5E121A0D01F92',
      val_id: '200105225826116qFnATY9sHIwo',
      amount: '10.00',
      card_type: 'VISA-Dutch Bangla',
      store_amount: '9.75',
      card_no: '418117XXXXXX6675',
      bank_tran_id: '200105225825DBgSoRGLvczhFjj',
      status: 'VALID',
      tran_date: '2020-01-05 22:58:21',
      currency: 'BDT',
      card_issuer: 'TRUST BANK, LTD.',
      card_brand: 'VISA',
      card_issuer_country: 'Bangladesh',
      card_issuer_country_code: 'BD',
      store_id: 'test_testemi',
      verify_sign: 'd42fab70ae0bcbda5280e7baffef60b0',
      verify_key: 'amount,bank_tran_id,base_fair,card_brand,card_issuer,card_issuer_country,card_issuer_country_code,card_no,card_type,currency,currency_amount,currency_rate,currency_type,risk_level,risk_title,status,store_amount,store_id,tran_date,tran_id,val_id,value_a,value_b,value_c,value_d',
      verify_sign_sha2: '02c0417ff467c109006382d56eedccecd68382e47245266e7b47abbb3d43976e',
      currency_type: 'BDT',
      currency_amount: '10.00',
      currency_rate: '1.0000',
      base_fair: '0.00',
      value_a: '',
      value_b: '',
      value_c: '',
      value_d: '',
      risk_level: '0',
      risk_title: 'Safe',
    };
    const password = 'test_testemi@ssl';
    assert.equal(verifyIpnSignature(payload, password), true);
    assert.equal(verifyIpnSignature({ ...payload, verify_sign_sha2: undefined }, password), true);
    assert.equal(verifyIpnSignature({ ...payload, verify_sign: undefined }, password), true);
    assert.equal(verifyIpnSignature({ ...payload, amount: '999.00' }, password), false);
    assert.equal(
      verifyIpnSignature({ ...payload, verify_sign_sha2: '0'.repeat(64) }, password),
      false
    );
  });

  it('accepts valid MD5 verify_sign and SHA-256 verify_sign_sha2 signatures', () => {
    const payload = buildSignedPayload();
    assert.equal(verifyIpnSignature(payload, STORE_PASSWORD), true);
    assert.equal(verifyIpnSignature({ ...payload, verify_sign_sha2: undefined }, STORE_PASSWORD), true);
    assert.equal(verifyIpnSignature({ ...payload, verify_sign: undefined }, STORE_PASSWORD), true);
  });

  it('rejects tampered payloads, bad signatures and injected signature keys', () => {
    const payload = buildSignedPayload();
    assert.equal(verifyIpnSignature({ ...payload, amount: '1.00' }, STORE_PASSWORD), false);
    assert.equal(verifyIpnSignature({ ...payload, verify_sign: 'z'.repeat(32) }, STORE_PASSWORD), false);
    assert.equal(verifyIpnSignature({ ...payload, verify_sign: payload.verify_sign.slice(0, 30) }, STORE_PASSWORD), false);
    assert.equal(verifyIpnSignature({ ...payload, verify_key: 'tran_id,store_passwd' }, STORE_PASSWORD), false);
    assert.equal(verifyIpnSignature({ ...payload, verify_key: '' }, STORE_PASSWORD), false);
    assert.equal(verifyIpnSignature({}, STORE_PASSWORD), false);
    assert.equal(verifyIpnSignature(payload, 'wrong-password'), false);
    assert.equal(verifyIpnSignature({ ...payload, val_id: ['a', 'b'] }, STORE_PASSWORD), false);
    assert.equal(
      verifyIpnSignature({ ...payload, verify_key: 'tran_id,__proto__', ['__proto__']: 'evil' }, STORE_PASSWORD),
      false
    );
    assert.equal(
      verifyIpnSignature({ ...payload, verify_key: Array.from({ length: 51 }, (_, i) => `field_${i}`).join(',') }, STORE_PASSWORD),
      false
    );
  });
});

describe('F1: SSLCommerz sandboxed gateway client', () => {
  it('initiates a session via sandbox with only safe fields returned', async () => {
    const { fetchImpl, calls } = makeFetchImpl({
      status: 'SUCCESS',
      sessionkey: 'SESSION_KEY_123',
      GatewayPageURL: GATEWAY_PAGE_URL,
    });
    const client = createSslcommerzClient({ fetchImpl, config: sandboxEnv });

    const result = await client.initiateSession({
      transactionId: 'HF_12345678_abcd1234',
      amount: 999,
      currency: 'BDT',
      subscriptionId: 'sub-1',
      userId: 'user-1',
      customer: { name: 'Test User', email: 'user@hireflow.test' },
    });

    assert.deepEqual(result, { sessionKey: 'SESSION_KEY_123', gatewayPageUrl: GATEWAY_PAGE_URL });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://sandbox.sslcommerz.com/gwprocess/v4/api.php');
    assert.equal(calls[0].options.method, 'POST');
    assert.equal(calls[0].options.redirect, 'error');
    const body = new URLSearchParams(calls[0].options.body);
    assert.equal(body.get('store_id'), STORE_ID);
    assert.equal(body.get('store_passwd'), STORE_PASSWORD);
    assert.equal(body.get('total_amount'), '999.00');
    assert.equal(body.get('currency'), 'BDT');
    assert.equal(body.get('tran_id'), 'HF_12345678_abcd1234');
    assert.equal(body.get('shipping_method'), 'NO');
    assert.equal(body.get('multi_card_name'), '');
    assert.equal(body.get('num_of_item'), '1');
    assert.equal(body.get('product_name'), 'HireFlow Premium Subscription');
    assert.equal(body.get('product_profile'), 'general');
    assert.equal(body.get('success_url'), 'https://staging.hireflow.test/api/payments/sslcommerz/success');
    assert.equal(body.get('ipn_url'), 'https://staging.hireflow.test/api/payments/sslcommerz/ipn');
    assert.equal(body.get('emi_option'), '0');
    assert.ok(!JSON.stringify(result).includes(STORE_PASSWORD));
    assert.ok(!JSON.stringify(result).includes(STORE_ID));
  });

  it('never exposes internal stack traces in API error responses', async () => {
    const app = express();
    app.get('/error', (_req, _res, next) => {
      next(new ApiError(503, 'Payment gateway is temporarily unavailable'));
    });
    app.use(errorHandler);

    const response = await request(app).get('/error');
    assert.equal(response.status, 503);
    assert.deepEqual(response.body, {
      success: false,
      message: 'Payment gateway is temporarily unavailable',
    });
  });

  it('rejects live mode, invalid amounts, bad URLs and failed gateway responses without leaking secrets', async () => {
    const { fetchImpl, calls } = makeFetchImpl({ status: 'FAILED', failedreason: `bad store_passwd=${STORE_PASSWORD}` });
    const liveClient = createSslcommerzClient({ fetchImpl, config: { ...sandboxEnv, sslcommerzIsLive: true } });
    await assert.rejects(
      () => liveClient.initiateSession({ transactionId: 'HF_1_abcd1234', amount: 999, currency: 'BDT' }),
      (err) => err.statusCode === 503 && /sandbox mode is required/i.test(err.message)
    );
    assert.equal(calls.length, 0);

    const client = createSslcommerzClient({ fetchImpl, config: sandboxEnv });
    await assert.rejects(
      () => client.initiateSession({ transactionId: 'HF_1_abcd1234', amount: 2, currency: 'BDT' }),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () => client.initiateSession({ transactionId: 'HF_1_abcd1234', amount: 999, currency: 'USD' }),
      (err) => err.statusCode === 400
    );

    const { messages } = await captureConsoleErrors(() =>
      assert.rejects(
        () => client.initiateSession({ transactionId: 'HF_1_abcd1234', amount: 999, currency: 'BDT' }),
        (err) => err.statusCode === 503
      )
    );
    assert.equal(messages.length, 1);
    assert.ok(!messages.join(' ').includes(STORE_PASSWORD));
    assert.ok(!messages.join(' ').includes(STORE_ID));
    assert.ok(!messages.join(' ').includes('failedreason'));
  });

  it('rejects unsafe redirect hosts, malformed JSON and timeouts safely', async () => {
    const unsafe = makeFetchImpl({ status: 'SUCCESS', GatewayPageURL: 'https://evil.example/pay' });
    const unsafeClient = createSslcommerzClient({ fetchImpl: unsafe.fetchImpl, config: sandboxEnv });
    await assert.rejects(
      () => unsafeClient.initiateSession({ transactionId: 'HF_1_abcd1234', amount: 999, currency: 'BDT' }),
      (err) => err.statusCode === 503
    );

    const malformed = makeFetchImpl('<html>not json</html>');
    const malformedClient = createSslcommerzClient({ fetchImpl: malformed.fetchImpl, config: sandboxEnv });
    await assert.rejects(
      () => malformedClient.initiateSession({ transactionId: 'HF_1_abcd1234', amount: 999, currency: 'BDT' }),
      (err) => err.statusCode === 503 && /invalid response/i.test(err.message)
    );

    const timeoutError = Object.assign(new Error('The operation was aborted due to timeout'), {
      name: 'TimeoutError',
      code: 'ABORT_ERR',
    });
    const { messages } = await captureConsoleErrors(async () => {
      const client = createSslcommerzClient({
        fetchImpl: async () => {
          throw timeoutError;
        },
        config: sandboxEnv,
      });
      await assert.rejects(
        () => client.initiateSession({ transactionId: 'HF_1_abcd1234', amount: 999, currency: 'BDT' }),
        (err) => err.statusCode === 503 && /temporarily unavailable/i.test(err.message)
      );
    });
    assert.ok(messages.join(' ').includes('TimeoutError[ABORT_ERR]'));
    assert.ok(!messages.join(' ').includes(STORE_PASSWORD));
  });

  it('calls the Order Validation API with val_id and returns sanitized normalized data', async () => {
    const { fetchImpl, calls } = makeFetchImpl({
      status: 'VALIDATED',
      tran_id: 'HF_12345678_abcd1234',
      val_id: 'VAL_TEST_12345',
      amount: '999.00',
      currency: 'BDT',
      currency_amount: '999.00',
      currency_type: 'BDT',
      bank_tran_id: 'BANK_TXN_001',
      risk_level: '0',
      risk_title: 'Safe',
      tran_date: '2026-12-28 12:00:00',
      card_no: 'SENSITIVE_CARD_NUMBER',
    });
    const client = createSslcommerzClient({ fetchImpl, config: sandboxEnv });
    const result = await client.validateByValId('VAL_TEST_12345');

    assert.equal(result.status, 'VALIDATED');
    assert.equal(result.tranId, 'HF_12345678_abcd1234');
    assert.equal(result.currencyAmount, 999);
    assert.equal(result.currencyType, 'BDT');
    assert.equal(result.bankTranId, 'BANK_TXN_001');
    assert.equal(result.riskLevel, 0);
    assert.deepEqual(Object.keys(result).sort(), [
      'amount', 'bankTranId', 'currency', 'currencyAmount', 'currencyType',
      'riskLevel', 'riskTitle', 'status', 'tranDate', 'tranId', 'valId',
    ]);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.startsWith('https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php?'));
    const query = new URL(calls[0].url).searchParams;
    assert.equal(query.get('val_id'), 'VAL_TEST_12345');
    assert.equal(query.get('store_id'), STORE_ID);
    assert.equal(query.get('store_passwd'), STORE_PASSWORD);
    assert.equal(query.get('format'), 'json');
    assert.equal(calls[0].options.method, 'GET');

    await assert.rejects(() => client.validateByValId('bad val id'), (err) => err.statusCode === 400);
    const empty = makeFetchImpl({ failedreason: 'invalid val_id' });
    const emptyClient = createSslcommerzClient({ fetchImpl: empty.fetchImpl, config: sandboxEnv });
    await assert.rejects(
      () => emptyClient.validateByValId('VAL_TEST_12345'),
      (err) => err.statusCode === 503 && /invalid response/i.test(err.message)
    );
  });

  it('validates by merchant transaction ID for later reconciliation', async () => {
    const { fetchImpl, calls } = makeFetchImpl({
      status: 'SUCCESS',
      element: [
        {
          status: 'VALIDATED',
          tran_id: 'HF_12345678_abcd1234',
          val_id: 'VAL_TEST_12345',
          currency_amount: '999.00',
          currency_type: 'BDT',
          bank_tran_id: 'BANK_TXN_001',
          risk_level: 0,
        },
      ],
    });
    const client = createSslcommerzClient({ fetchImpl, config: sandboxEnv });
    const result = await client.validateByTranId('HF_12345678_abcd1234');

    assert.equal(result.status, 'VALIDATED');
    assert.equal(result.tranId, 'HF_12345678_abcd1234');
    assert.equal(result.currencyAmount, 999);
    assert.equal(result.riskLevel, 0);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.startsWith('https://sandbox.sslcommerz.com/validator/api/merchantTransIDvalidationAPI.php?'));
    assert.equal(new URL(calls[0].url).searchParams.get('tran_id'), 'HF_12345678_abcd1234');

    const missing = makeFetchImpl({ status: 'FAILED' });
    const missingClient = createSslcommerzClient({ fetchImpl: missing.fetchImpl, config: sandboxEnv });
    const notFound = await missingClient.validateByTranId('HF_12345678_abcd1234');
    assert.equal(notFound.status, 'FAILED');
    assert.equal(notFound.tranId, 'HF_12345678_abcd1234');

    const emptyElement = makeFetchImpl({ status: 'SUCCESS', element: [] });
    const emptyClient = createSslcommerzClient({ fetchImpl: emptyElement.fetchImpl, config: sandboxEnv });
    const noElement = await emptyClient.validateByTranId('HF_12345678_abcd1234');
    assert.equal(noElement.status, 'NOT_FOUND');
  });

  it('fails closed on ambiguous risk levels, amounts, oversized fields and mismatched reconciliation records', async () => {
    for (const riskLevel of [[], false, {}, '0.0', '2', null, undefined, 'HIGH']) {
      const { fetchImpl } = makeFetchImpl({
        status: 'VALIDATED',
        tran_id: 'HF_12345678_abcd1234',
        currency_amount: '999.00',
        currency_type: 'BDT',
        risk_level: riskLevel,
        risk_title: 'R'.repeat(500),
      });
      const client = createSslcommerzClient({ fetchImpl, config: sandboxEnv });
      const result = await client.validateByValId('VAL_TEST_12345');
      assert.equal(result.riskLevel, null, `risk_level ${String(riskLevel)} must not normalize to safe`);
      assert.ok(result.riskTitle.length <= 60);
    }

    for (const amount of [[], false, '   ', {}]) {
      const { fetchImpl } = makeFetchImpl({
        status: 'VALIDATED',
        tran_id: 'HF_12345678_abcd1234',
        currency_amount: amount,
        currency_type: 'BDT',
        risk_level: '0',
      });
      const client = createSslcommerzClient({ fetchImpl, config: sandboxEnv });
      const result = await client.validateByValId('VAL_TEST_12345');
      assert.equal(result.currencyAmount, null);
    }

    const risky = makeFetchImpl({
      status: 'VALIDATED',
      tran_id: 'HF_12345678_abcd1234',
      currency_amount: '999.00',
      currency_type: 'BDT',
      risk_level: 1,
    });
    const riskyClient = createSslcommerzClient({ fetchImpl: risky.fetchImpl, config: sandboxEnv });
    assert.equal((await riskyClient.validateByValId('VAL_TEST_12345')).riskLevel, 1);

    const mismatch = makeFetchImpl({
      status: 'SUCCESS',
      element: [{ status: 'VALIDATED', tran_id: 'HF_OTHER_0000', risk_level: '0', currency_amount: '999.00' }],
    });
    const mismatchClient = createSslcommerzClient({ fetchImpl: mismatch.fetchImpl, config: sandboxEnv });
    const mismatched = await mismatchClient.validateByTranId('HF_12345678_abcd1234');
    assert.equal(mismatched.status, 'NOT_FOUND');
    assert.equal(mismatched.tranId, 'HF_12345678_abcd1234');
  });

  it('verifies callback signatures via client credentials', async () => {
    const { fetchImpl } = makeFetchImpl({});
    const client = createSslcommerzClient({ fetchImpl, config: sandboxEnv });
    const payload = buildSignedPayload();
    assert.equal(client.verifySignature(payload), true);
    assert.equal(client.verifySignature({ ...payload, currency_amount: '1.00' }), false);
    assert.equal(fetchImpl.callCount || 0, 0);
  });
});
