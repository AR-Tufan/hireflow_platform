import { ApiError } from '../utils/apiError.js';
import { safeErrorDetail } from '../utils/logSanitize.js';
import { env } from '../config/env.js';
import {
  SSLCOMMERZ_ENDPOINTS,
  SSLCOMMERZ_MAX_RESPONSE_CHARS,
  SSLCOMMERZ_PRODUCT_CATEGORY,
  assertSafeGatewayUrl,
  assertSandboxCredentials,
  assertTransactionId,
  assertValId,
  buildCallbackUrls,
  buildSandboxUrl,
  resolveSslcommerzTimeout,
  verifyIpnSignature,
} from '../config/sslcommerz.js';

/**
 * Isolated SSLCommerz sandbox gateway client.
 *
 * All HTTP access goes through an injectable `fetchImpl` so automated tests
 * never contact the real gateway. Credentials and signed URLs stay inside this
 * module; thrown errors and logs contain only generic, safe messages.
 */

const GATEWAY_UNAVAILABLE = 'Payment gateway is temporarily unavailable';
const INVALID_GATEWAY_RESPONSE = 'Payment gateway returned an invalid response';
const MAX_AMOUNT_BDT = 500000;
const MIN_AMOUNT_BDT = 10;

function safeText(value, maxLength, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxLength);
  return clean || fallback;
}

function numericString(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num.toFixed(2) : '';
}

function toNumberOrNull(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  const num = Number(value.trim());
  return Number.isFinite(num) ? num : null;
}

/** Accept only SSLCommerz's documented integer 0 (safe) or 1 (risky); anything else is unknown. */
function parseRiskLevel(value) {
  if (value === 0 || value === '0') return 0;
  if (value === 1 || value === '1') return 1;
  return null;
}

function stringOrEmpty(value, maxLength = 200) {
  const text = typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value);
  return text.trim().slice(0, maxLength);
}

async function requestJson({ url, method, body, timeoutMs, fetchImpl }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      ...(body ? { body } : {}),
      redirect: 'error',
      signal: controller.signal,
    });

    if (!response || response.ok === false || (typeof response.status === 'number' && response.status >= 400)) {
      throw new ApiError(503, GATEWAY_UNAVAILABLE);
    }

    let payload;
    if (typeof response.text === 'function') {
      const text = await response.text();
      if (text.length > SSLCOMMERZ_MAX_RESPONSE_CHARS) throw new ApiError(503, INVALID_GATEWAY_RESPONSE);
      try {
        payload = JSON.parse(text);
      } catch {
        throw new ApiError(503, INVALID_GATEWAY_RESPONSE);
      }
    } else if (typeof response.json === 'function') {
      payload = await response.json();
    } else {
      throw new ApiError(503, INVALID_GATEWAY_RESPONSE);
    }

    if (!payload || typeof payload !== 'object') throw new ApiError(503, INVALID_GATEWAY_RESPONSE);
    return payload;
  } catch (err) {
    if (err instanceof ApiError) {
      console.error('[sslcommerz] Gateway rejected request:', safeErrorDetail(err));
      throw err;
    }
    console.error('[sslcommerz] Gateway request failed:', safeErrorDetail(err));
    throw new ApiError(503, GATEWAY_UNAVAILABLE);
  } finally {
    clearTimeout(timer);
  }
}

function normalizeValidation(payload, fallbackTranId = '') {
  const status = stringOrEmpty(payload.status, 30).toUpperCase();
  if (!status) throw new ApiError(503, INVALID_GATEWAY_RESPONSE);
  return {
    status,
    tranId: stringOrEmpty(payload.tran_id, 50) || fallbackTranId,
    valId: stringOrEmpty(payload.val_id, 50),
    amount: toNumberOrNull(payload.amount),
    currency: stringOrEmpty(payload.currency, 10).toUpperCase(),
    currencyAmount: toNumberOrNull(payload.currency_amount),
    currencyType: stringOrEmpty(payload.currency_type, 10).toUpperCase(),
    bankTranId: stringOrEmpty(payload.bank_tran_id, 100),
    riskLevel: parseRiskLevel(payload.risk_level),
    riskTitle: stringOrEmpty(payload.risk_title, 60),
    tranDate: stringOrEmpty(payload.tran_date, 40),
  };
}

function buildValidationQuery({ credentials, params }) {
  const query = new URLSearchParams({
    store_id: credentials.storeId,
    store_passwd: credentials.storePassword,
    v: '1',
    format: 'json',
  });
  for (const [key, value] of Object.entries(params)) {
    query.set(key, value);
  }
  return query.toString();
}

/**
 * Create a sandbox-only client. `fetchImpl` defaults to global fetch but can be
 * injected in tests to assert request shapes without any real network calls.
 */
export function createSslcommerzClient({ fetchImpl = globalThis.fetch, config = env } = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new ApiError(503, GATEWAY_UNAVAILABLE);
  }

  const getCredentials = () => assertSandboxCredentials(config);
  const timeoutMs = resolveSslcommerzTimeout(config.sslcommerzTimeoutMs);

  async function initiateSession({ transactionId, amount, currency, subscriptionId, userId, customer = {}, callbackUrls }) {
    if (config.sslcommerzIsLive === true || String(config.sslcommerzIsLive).toLowerCase() === 'true') {
      throw new ApiError(503, 'Live SSLCommerz mode is disabled; sandbox mode is required');
    }
    const credentials = getCredentials();
    const tranId = assertTransactionId(transactionId);
    const price = Number(amount);
    if (
      !Number.isFinite(price) ||
      price < MIN_AMOUNT_BDT ||
      price > MAX_AMOUNT_BDT ||
      String(currency || '').toUpperCase() !== 'BDT'
    ) {
      throw new ApiError(400, 'Payment amount or currency is invalid');
    }

    const urls = callbackUrls || buildCallbackUrls(config.backendUrl, config.nodeEnv);
    const name = safeText(customer.name, 50, 'HireFlow Customer');
    const email = safeText(customer.email, 100, 'customer@hireflow.test');
    const phone = safeText(customer.phone, 20, '01700000000');
    const address = safeText(customer.address, 100, 'Dhaka');
    const city = safeText(customer.city, 50, 'Dhaka');

    const body = new URLSearchParams({
      store_id: credentials.storeId,
      store_passwd: credentials.storePassword,
      total_amount: numericString(price),
      currency: 'BDT',
      tran_id: tranId,
      product_category: SSLCOMMERZ_PRODUCT_CATEGORY,
      product_name: 'HireFlow Premium Subscription',
      product_profile: 'general',
      num_of_item: '1',
      shipping_method: 'NO',
      multi_card_name: '',
      success_url: safeText(urls.successUrl, 255),
      fail_url: safeText(urls.failUrl, 255),
      cancel_url: safeText(urls.cancelUrl, 255),
      ipn_url: safeText(urls.ipnUrl, 255),
      emi_option: '0',
      cus_name: name,
      cus_email: email,
      cus_add1: address,
      cus_add2: address,
      cus_city: city,
      cus_state: city,
      cus_postcode: '1000',
      cus_country: 'Bangladesh',
      cus_phone: phone,
      ship_name: name,
      ship_add1: address,
      ship_add2: address,
      ship_city: city,
      ship_state: city,
      ship_postcode: '1000',
      ship_country: 'Bangladesh',
      value_a: safeText(String(subscriptionId || ''), 255),
      value_b: safeText(String(userId || ''), 255),
    });

    // Fixed sandbox endpoint: credentials can never redirect a session to live.
    const payload = await requestJson({
      url: buildSandboxUrl(SSLCOMMERZ_ENDPOINTS.initiate),
      method: 'POST',
      body: body.toString(),
      timeoutMs,
      fetchImpl,
    });

    if (payload.status !== 'SUCCESS' || typeof payload.GatewayPageURL !== 'string') {
      console.error('[sslcommerz] Session initiation rejected');
      throw new ApiError(503, GATEWAY_UNAVAILABLE);
    }

    const gatewayPageUrl = assertSafeGatewayUrl(payload.GatewayPageURL);
    const sessionKey = typeof payload.sessionkey === 'string' ? safeText(payload.sessionkey, 50) : '';

    // Return only the public redirect target and session key; never credentials
    // or the raw gateway response.
    return { sessionKey, gatewayPageUrl };
  }

  async function validateByValId(valId) {
    const credentials = getCredentials();
    const val = assertValId(valId);
    const query = buildValidationQuery({ credentials, params: { val_id: val } });
    const payload = await requestJson({
      url: `${buildSandboxUrl(SSLCOMMERZ_ENDPOINTS.validate)}?${query}`,
      method: 'GET',
      timeoutMs,
      fetchImpl,
    });
    return normalizeValidation(payload, '');
  }

  /**
   * Reconciliation lookup by our own transaction ID. SSLCommerz returns
   * { status: 'SUCCESS', element: [ ... ] } when a transaction exists; a missing
   * element is normalized to status NOT_FOUND rather than an exception.
   */
  async function validateByTranId(tranId) {
    const credentials = getCredentials();
    const tran = assertTransactionId(tranId);
    const query = buildValidationQuery({ credentials, params: { tran_id: tran } });
    const payload = await requestJson({
      url: `${buildSandboxUrl(SSLCOMMERZ_ENDPOINTS.validateByTranId)}?${query}`,
      method: 'GET',
      timeoutMs,
      fetchImpl,
    });

    const element = Array.isArray(payload.element) ? payload.element[0] : payload.element;
    if (element && typeof element === 'object') {
      const elementTranId = typeof element.tran_id === 'string' ? element.tran_id.trim() : '';
      // Fail closed if the gateway returns a record for a different transaction.
      if (elementTranId && elementTranId !== tran) {
        return normalizeValidation({ status: 'NOT_FOUND', tran_id: tran }, tran);
      }
      return normalizeValidation(element, tran);
    }
    const topLevelStatus = stringOrEmpty(payload.status).toUpperCase();
    const status = topLevelStatus && topLevelStatus !== 'SUCCESS' ? topLevelStatus : 'NOT_FOUND';
    return normalizeValidation({ status, tran_id: tran }, tran);
  }

  function verifySignature(payload) {
    return verifyIpnSignature(payload, getCredentials().storePassword);
  }

  return Object.freeze({
    initiateSession,
    validateByValId,
    validateByTranId,
    verifySignature,
  });
}

export const sslcommerzClient = createSslcommerzClient();
