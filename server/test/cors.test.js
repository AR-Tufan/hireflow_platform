import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import express from 'express';
import request from 'supertest';

import { createCorsMiddleware } from '../src/app.js';

function createCorsApp(frontendOrigins) {
  const app = express();
  app.use(createCorsMiddleware({
    frontendOrigins,
    callbackOrigins: ['https://sandbox.sslcommerz.com'],
  }));
  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.post('/api/payments/sslcommerz/success', (_req, res) => res.json({ ok: true }));
  app.post('/api/payments/sslcommerz/ipn', (_req, res) => res.json({ ok: true }));
  return app;
}

describe('CORS: explicit trusted frontend origins', () => {
  it('allows localhost, loopback IP and configured public frontend origins', async () => {
    const app = createCorsApp([
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'https://frontend.example.ngrok-free.app',
    ]);

    for (const origin of [
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'https://frontend.example.ngrok-free.app',
    ]) {
      const response = await request(app).get('/health').set('Origin', origin);
      assert.equal(response.status, 200);
      assert.equal(response.headers['access-control-allow-origin'], origin);
      assert.equal(response.headers['access-control-allow-credentials'], 'true');
    }
  });

  it('allows server-to-server requests without an Origin header', async () => {
    const response = await request(createCorsApp(['http://localhost:5173']))
      .post('/health')
      .send({ status: 'VALID' });
    assert.equal(response.status, 404);
  });

  it('rejects untrusted origins without a wildcard', async () => {
    const app = createCorsApp([
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'https://frontend.example.ngrok-free.app',
    ]);
    const response = await request(app)
      .get('/health')
      .set('Origin', 'https://evil.example');

    assert.equal(response.status, 500);
    assert.equal(response.headers['access-control-allow-origin'], undefined);
    assert.equal(response.headers['access-control-allow-credentials'], undefined);
  });

  it('allows only the exact sandbox origin on SSLCommerz callback routes', async () => {
    const app = createCorsApp(['http://localhost:5173']);

    const sandbox = await request(app)
      .post('/api/payments/sslcommerz/success')
      .set('Origin', 'https://sandbox.sslcommerz.com')
      .send({ tran_id: 'HF_TEST_CALLBACK' });
    assert.equal(sandbox.status, 200);
    assert.equal(sandbox.headers['access-control-allow-origin'], 'https://sandbox.sslcommerz.com');

    const frontend = await request(app)
      .post('/api/payments/sslcommerz/success')
      .set('Origin', 'http://localhost:5173')
      .send({ tran_id: 'HF_TEST_CALLBACK' });
    assert.equal(frontend.status, 500);
    assert.equal(frontend.headers['access-control-allow-origin'], undefined);

    const malicious = await request(app)
      .post('/api/payments/sslcommerz/success')
      .set('Origin', 'https://evil.example')
      .send({ tran_id: 'HF_TEST_CALLBACK' });
    assert.equal(malicious.status, 500);
    assert.equal(malicious.headers['access-control-allow-origin'], undefined);
  });

  it('allows server-to-server IPN requests without an Origin header', async () => {
    const response = await request(createCorsApp(['http://localhost:5173']))
      .post('/api/payments/sslcommerz/ipn')
      .send({ tran_id: 'HF_TEST_IPN' });
    assert.equal(response.status, 200);
    assert.equal(response.headers['access-control-allow-origin'], undefined);
  });
});
