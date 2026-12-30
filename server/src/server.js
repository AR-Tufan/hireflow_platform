import app from './app.js';
import { env } from './config/env.js';
import { connectDB } from './config/db.js';
import { ensureDefaultPlans } from './services/plan.service.js';

async function start() {
  try {
    await connectDB();
    const seededPlans = await ensureDefaultPlans();
    if (seededPlans > 0) {
      console.log(`[server] Seeded ${seededPlans} default subscription plan(s)`);
    }
    app.listen(env.port, () => {
      console.log(`[server] HireFlow API running on http://localhost:${env.port}`);
    });
  } catch (err) {
    console.error('[server] Failed to start:', err.message);
    process.exit(1);
  }
}

start();
