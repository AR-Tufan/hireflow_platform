import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';
import { badRequest } from '../utils/apiError.js';
import { sslcommerzClient } from '../services/sslcommerz.service.js';
import {
  createCheckout,
  verifyAndSettle,
  markPaymentCallbackOutcome,
  processIpn,
  getMyPaymentStatus,
  getCheckoutRedirectUrls,
} from '../services/payment.service.js';

export function buildCheckoutResponse(result) {
  const subscription = result.subscription;
  const plan = subscription.plan || subscription.planSnapshot || {};
  return {
    gatewayPageUrl: result.gatewayPageUrl,
    sessionKey: result.sessionKey,
    subscription: {
      id: subscription._id,
      status: subscription.status,
      plan: {
        id: plan.id || plan._id || plan.planId,
        name: plan.name,
        slug: plan.slug,
        price: plan.price,
        currency: plan.currency,
      },
    },
    payment: {
      id: result.payment._id,
      transactionId: result.payment.transactionId,
      amount: result.payment.amount,
      currency: result.payment.currency,
      status: result.payment.status,
    },
  };
}

export function createPaymentController({ gatewayClient = sslcommerzClient } = {}) {
  const callbackParams = (req) => ({
    ...(req.query || {}),
    ...(req.body || {}),
  });

  const initiateCheckout = asyncHandler(async (req, res) => {
    const { planId } = req.body;
    if (!planId) throw badRequest('planId is required');

    const result = await createCheckout({
      user: req.user,
      planId,
      ip: req.ip,
    });
    return sendSuccess(res, buildCheckoutResponse(result), 'Checkout initiated. Redirect to the gateway URL to complete payment.');
  });

  const sslcommerzSuccess = asyncHandler(async (req, res) => {
    const params = callbackParams(req);
    const transactionId = typeof params.tran_id === 'string' ? params.tran_id.trim() : '';
    const valId = typeof params.val_id === 'string' ? params.val_id.trim() : '';
    await verifyAndSettle({ transactionId, valId: valId || undefined, gatewayClient });
    return res.redirect(getCheckoutRedirectUrls().success);
  });

  const sslcommerzFail = asyncHandler(async (req, res) => {
    return res.redirect(getCheckoutRedirectUrls().fail);
  });

  const sslcommerzCancel = asyncHandler(async (req, res) => {
    return res.redirect(getCheckoutRedirectUrls().cancel);
  });

  const sslcommerzIpn = asyncHandler(async (req, res) => {
    const result = await processIpn({ payload: req.body || {}, gatewayClient });
    return sendSuccess(
      res,
      { acknowledged: result.acknowledged },
      result.acknowledged ? 'IPN processed' : 'IPN rejected',
      200
    );
  });

  const getPaymentStatus = asyncHandler(async (req, res) => {
    const status = await getMyPaymentStatus(req.user._id);
    return sendSuccess(res, status, 'Payment status retrieved');
  });

  return {
    initiateCheckout,
    sslcommerzSuccess,
    sslcommerzFail,
    sslcommerzCancel,
    sslcommerzIpn,
    getPaymentStatus,
  };
}

const paymentController = createPaymentController();
export const initiateCheckout = paymentController.initiateCheckout;
export const sslcommerzSuccess = paymentController.sslcommerzSuccess;
export const sslcommerzFail = paymentController.sslcommerzFail;
export const sslcommerzCancel = paymentController.sslcommerzCancel;
export const sslcommerzIpn = paymentController.sslcommerzIpn;
export const getPaymentStatus = paymentController.getPaymentStatus;
