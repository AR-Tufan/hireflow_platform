import { Router } from 'express';
import { protect } from '../middleware/auth.js';
import { paymentCallbackRateLimit, paymentRateLimit } from '../middleware/rateLimit.js';
import {
  initiateCheckout,
  sslcommerzSuccess,
  sslcommerzFail,
  sslcommerzCancel,
  sslcommerzIpn,
  getPaymentStatus,
} from '../controllers/payment.controller.js';

const router = Router();

// Checkout initiation (authenticated, rate limited)
router.post('/checkout', protect, paymentRateLimit, initiateCheckout);
router.get('/status', protect, getPaymentStatus);

// SSLCommerz sandbox gateway callbacks (no auth required — called by the gateway/browser)
router.get('/sslcommerz/success', paymentCallbackRateLimit, sslcommerzSuccess);
router.get('/sslcommerz/fail', paymentCallbackRateLimit, sslcommerzFail);
router.get('/sslcommerz/cancel', paymentCallbackRateLimit, sslcommerzCancel);
router.post('/sslcommerz/success', paymentCallbackRateLimit, sslcommerzSuccess);
router.post('/sslcommerz/fail', paymentCallbackRateLimit, sslcommerzFail);
router.post('/sslcommerz/cancel', paymentCallbackRateLimit, sslcommerzCancel);
router.post('/sslcommerz/ipn', paymentCallbackRateLimit, sslcommerzIpn);

export default router;
