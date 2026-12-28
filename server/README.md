# HireFlow API

Express.js + MongoDB (Mongoose) REST API for the HireFlow MERN job board.

## Setup

```bash
cd server
npm install
cp .env.example .env        # Windows: copy .env.example .env
# edit MONGO_URI and JWT_SECRET in .env
npm run seed                # optional: load demo data
npm run dev                 # http://localhost:5000
```

If MongoDB is not installed locally, use a free [MongoDB Atlas](https://www.mongodb.com/atlas) cluster and put its connection string in `MONGO_URI`. See [MONGODB_ATLAS_SETUP.md](../MONGODB_ATLAS_SETUP.md) for step-by-step Atlas instructions.

After setting `MONGO_URI`, run `npm run setup:db` to create all collections and indexes without inserting data (safe to re-run). It is also available from the project root as `npm run setup:db`.

**Upgrading an existing Phase 2 database:** `setup:db` never drops indexes. If an earlier build created `uniq_active_credit_reference_per_user_type` without the `referenceId: { $type: 'string', $gt: '' }` partial filter, `setup:db` stops with an explicit conflict message. Run `npm run migrate:indexes` (read-only duplicate preflight plus creation of missing indexes), fix any reported duplicate keys, then run `npm run migrate:indexes -- --replace-legacy-credit-index` to drop only that legacy index and recreate the hardened one. The migration is idempotent and never deletes documents; repeat runs are safe.

`npm run seed:plans` upserts the default DB-driven subscription plans without deleting any documents (safe for any environment). `npm run seed` inserts demo data and **clears all collections**; it is blocked in production and disabled in development unless `ALLOW_DESTRUCTIVE_SEED=true` is set explicitly.

## Response format

```json
{ "success": true, "message": "OK", "data": {}, "meta": {} }
```

Errors use `{ "success": false, "message": "...", "details": [...] }`.

Authenticated requests require `Authorization: Bearer <token>` (a `token` cookie also works).

## API endpoints

Base URL: `/api`

### Auth (`/auth`)
| Method | Path | Access | Description |
|---|---|---|---|
| POST | `/auth/register/seeker` | public | Register a job seeker (`name`, `email`, `password`, `confirmPassword`) |
| POST | `/auth/register/employer` | public | Register employer (`companyName`, `email`, `password`, `confirmPassword`) |
| POST | `/auth/register` | public | Register with `role: seeker\|employer` |
| POST | `/auth/login` | public | Login, returns `{ token, user }` |
| POST | `/auth/logout` | any | Clear token cookie |
| GET | `/auth/me` | auth | Current user |
| POST | `/auth/forgot-password` | public | Create a 30-minute reset token |
| POST | `/auth/reset-password` | public | `{ token, newPassword, confirmPassword }` |

### Users (`/users`)
| Method | Path | Access | Description |
|---|---|---|---|
| PATCH | `/users/me` | auth | Update profile (name, email, phone, location, resume fields) |
| PATCH | `/users/me/password` | auth | Change password |
| GET | `/users/me/resume` | auth | Resume details |
| PUT | `/users/me/resume` | auth | Update resume (skills, experience, education, projects, etc.) |
| POST | `/users/me/resume/upload` | auth | Upload a PDF CV (multipart field `resume`, max 5MB); saves the file in `server/uploads/` and its URL in `resume.resumeUrl` |
| GET | `/users/me/stats` | seeker | Dashboard counters |
| GET | `/users/me/employer-stats` | employer | Dashboard counters |
| GET | `/users/:id` | auth | Public user details |

### Companies (`/companies`)
`GET /` (filters: `industry`, `location`, `verified`), `GET /:id` (id or slug), `GET /me`,
`POST /`, `PUT /me`, `PUT /:id`, `DELETE /:id` (employer owner or admin).

Employer profile fields: `name`/`companyName`, `website`, `about`/`aboutCompany`, `industry`, `location`, `size`, `foundedYear`, `logo`, `socialLinks`.

### Jobs (`/jobs`)
| Method | Path | Access | Description |
|---|---|---|---|
| GET | `/jobs` | public | Search/filter (`q`, `category`, `jobType`, `location`, `skills`, `featured`, `status`, `company`, `mine`, `sort`, `page`, `limit`) |
| GET | `/jobs/:id` | public | Details (id or slug), increments views |
| POST | `/jobs` | employer/admin | Publish a job |
| PUT | `/jobs/:id` | owner/admin | Update |
| DELETE | `/jobs/:id` | owner/admin | Delete (also removes applications) |
| PATCH | `/jobs/:id/status` | owner/admin | `Active`/`Closed`/`Draft`/`Flagged` |
| PATCH | `/jobs/:id/flag` | admin | Flag for moderation |
| GET | `/jobs/:id/applicants` | owner/admin | Applicants with match score |
| GET | `/jobs/:id/ranking` | owner/admin | Candidates ranked by match score (cached; `?force=true` recalculates local scores) |
| GET | `/jobs/:id/ranking/:candidateId` | owner/admin | Ranking breakdown for one candidate/application |
| POST | `/jobs/:id/ranking/refresh` | owner/admin | Recalculate local scores (`{ ai: true }` also regenerates Gemini insights) |

Create-job fields (matching the UI): `title`, `category`, `jobType`, `location`, `salary` (or `salaryRange`), `skills` (array or comma string), `preferredSkills` (array or comma string), `description`, `responsibilities`, `requirements`, `applicationDeadline`, `status`.

### Applications (`/applications`)
| Method | Path | Access | Description |
|---|---|---|---|
| POST | `/applications` or `/applications/apply/:jobId` | seeker | Apply (auto-computes match score + notifies employer) |
| GET | `/applications/me` | auth | My applications |
| GET | `/applications/:id` | participant/admin | Details incl. timeline |
| PATCH | `/applications/:id/status` | employer/admin | `Pending`/`Under Review`/`Shortlisted`/`Interview`/`Rejected`/`Hired` |
| PATCH | `/applications/:id/shortlist` | employer/admin | Shortlist candidate |
| PATCH | `/applications/:id/reject` | employer/admin | Reject candidate |
| DELETE | `/applications/:id` | seeker | Withdraw a pending application |

### Interviews (`/interviews`)
`GET /` (own seeker/employer records), `GET /:id`, `POST /` (employer: `application`, `dateTime`, `platform`, `meetingLink`, `notes`), `PUT /:id`, `DELETE /:id`. Scheduling also updates application status and notifies the seeker.

### Notifications (`/notifications`)
`GET /` (`isRead`, paging, `unreadCount`), `PATCH /:id/read`, `PATCH /read-all`, `DELETE /:id`.

### Saved jobs (`/saved-jobs`)
`GET /`, `POST /` (`job`), `POST /toggle/:jobId`, `DELETE /:jobId`.

### Contact (`/contact`)
`POST /` public (`name`, `email`, `message`); admin can `GET /` and `PATCH /:id`.

### Admin (`/admin`)
`GET /stats`, `GET /registrations`, `GET /users`, `PATCH /users/:id/status`, `GET /employers` (`verificationStatus`), `PATCH /employers/:id/verify` (`status: verify|reject`), `GET /jobs`, `DELETE /jobs/:id`, `GET /reports`.

### Meta (`/meta`)
`GET /meta` — categories, job types, statuses, platforms, timeline stages, locations (for populating frontend selects).

### Subscriptions (`/subscriptions`)
| Method | Path | Access | Description |
|---|---|---|---|
| GET | `/subscriptions/plans` | public | DB-driven plans (`?targetRole=employer\|seeker`); prices/limits/credits come from MongoDB, not source code |
| GET | `/subscriptions/me` | auth | Current subscription, effective access and credit balance |
| GET | `/subscriptions/access` | auth | Effective features, plan and exemption status (admin always exempt) |
| GET | `/subscriptions/history` | auth | Own subscription history (paged) |
| GET | `/subscriptions/credits` | auth | AI credit summary |
| GET | `/subscriptions/credits/transactions` | auth | Own credit transaction ledger (paged, optional `?type=credit\|debit\|refund\|expiry`) |
| POST | `/subscriptions/:id/cancel` | auth (owner) | Cancel own subscription and expire unused credits |

Existing free features, free Gemini CV analysis and free candidate ranking are unchanged and never require a subscription. Checkout, SSLCommerz payment callbacks and activation are added in a separate phase; no mock activation endpoint exists.

## Demo accounts (after `npm run seed`)

Password for all: `password123`

| Role | Email |
|---|---|
| admin | admin@hireflow.test |
| seeker | rahim@email.com |
| seeker | karim.khan@email.com |
| employer | hr@techbd.com |
| employer (pending verification) | karim@abc.com |
| employer | hr@google.test |

## AI-powered candidate ranking (Google Gemini Free Tier)

### Key setup (backend only)

1. Create a free API key at [Google AI Studio](https://aistudio.google.com/apikey).
2. Add it to `server/.env` (never to frontend `.env` files or source code):

```env
GEMINI_API_KEY=your_api_key
GEMINI_MODEL=gemini-3.5-flash-lite
```

`gemini-3.5-flash-lite` is a currently supported stable model with Free Tier access and structured-output support. The backend uses `@google/genai`; if `GEMINI_MODEL` is retired, the service discovers a currently supported Flash model through `models.list` and retries. If no key is configured, ranking continues with local evidence-based scoring and no Gemini calls are made.

Optional cost controls (defaults shown):

```env
GEMINI_TIMEOUT_MS=20000
GEMINI_MAX_CALLS_PER_MINUTE=8
GEMINI_MAX_CALLS_PER_DAY=100
GEMINI_QUOTA_COOLDOWN_MS=600000
GEMINI_MAX_CV_CHARS=18000
```

### Architecture

- **PDF extraction** (`pdfText.service.js`): extracts selectable text from the stored PDF; scanned, empty, corrupt and password-protected PDFs produce an explicit status/message instead of a fabricated score.
- **CV analysis** (`gemini.service.js`, `aiCvAnalysis.service.js`): sends extracted CV text to Gemini once per unique CV text hash using strict `responseSchema` JSON (`skills`, `programmingLanguages`, `frameworks`, `databases`, `tools`, `yearsOfExperience`, `experience`, `education`, `projects`, `certifications`, `achievements`, `summary`). Prompts treat CV/job text as untrusted data; hallucinated skills are rejected against the existing skill taxonomy and CV text. The result is cached on `User.resume.aiAnalysis` and reused across every job.
- **Job-specific evaluation** (`aiMatching.service.js`): Gemini assesses semantic relevance (0–100 or `null`), rationale, relevant experience/projects, preferred skills, summary, strengths and improvement areas. Cached on `Application.ranking.ai` keyed by `(jobHash, cvHash, AI_ANALYSIS_VERSION)`; refreshing the ranking page does not call Gemini.
- **Transparent scoring** (`candidateRanking.service.js`, `config/ranking.js`): the backend computes the final percentage from verified evidence: required skills 50%, relevant experience 20%, education 10%, projects 10%, AI semantic relevance 10% (all configurable via `RANKING_WEIGHT_*`). Unavailable components are dropped and remaining weights are renormalised. Skills are normalised through `skillTaxonomy.js` (`React=React.js`, `Node=Node.js`, `JS=JavaScript`, `Mongo=MongoDB`, `Express=Express.js`) and deduplicated. The response includes `breakdown` and `explanation` so every score is reproducible.

### Database changes

- `User.resume.aiAnalysis`: cached Gemini CV profile, keyed by CV text hash + `AI_ANALYSIS_VERSION`.
- `Job.preferredSkills`: optional preferred skills array.
- `Application.ranking.preferredSkills` and `Application.ranking.ai`: cached preferred-skill match and job-specific Gemini evaluation.
- `Application.ranking.jobSkillsHash` includes preferred skills, title, description and requirements so changed job criteria invalidate cached rankings.

### Security, fairness and fallback

- Ranking endpoints require authentication and job ownership (`protect` + `canManageJob`); invalid IDs return 400, unknown jobs 404.
- Private CVs are only served via `/api/users/applications/:id/resume` with ownership checks; ranking responses expose only that API path, never a raw `/uploads/` URL or the Gemini key.
- Gemini requests are throttled per minute/day with a quota cooldown, timeout and retry/backoff. Quota, rate limit, model, configuration, invalid JSON and network errors degrade gracefully to cached/local scoring with a clear user-facing notice; a valid cached AI evaluation is never discarded on a failed refresh.
- Scoring uses job-related qualifications only (skills, experience, education, projects, semantic relevance). It never considers protected characteristics (gender, age, religion, race/ethnicity, marital status, disability, photo/appearance) and never automatically rejects a candidate.

## Subscription & credit infrastructure (Phase 2)

Plans, limits and AI credit grants are stored in MongoDB (`SubscriptionPlan`) and can be edited by admins without a code deployment. Default plans: Employer Free (0 BDT), Employer Pro (999 BDT), Employer Business (2499 BDT), Job Seeker Free (0 BDT), Job Seeker Pro (299 BDT). Applying to jobs remains free for job seekers.

Collections: `subscriptionplans`, `subscriptions`, `payments`, `credittransactions`, `auditlogs`.

Safety guarantees:
- A partial unique index on `subscriptions.user` for statuses `active`/`pending` prevents more than one open subscription per user, even under concurrent activation. `Payment.providerTransactionId`/`validationId` and `CreditTransaction.referenceId` use partial unique indexes so missing optional values never collide; `referenceId` is mandatory for every credit operation.
- AI credit allocation, deduction, refund and expiry use a ledger-first idempotency intent keyed by the unique `(user, referenceId, type)` index; `User.creditState.appliedReferences` is only a bounded hint, never the idempotency authority. Balances cannot go negative, the same billing period cannot be credited twice (period keys are `<subscriptionId>:P<n>`), and refunds must reference an applied debit of equal or smaller amount.
- On MongoDB Atlas / replica sets / sharded clusters, `User.aiCredits`, `CreditTransaction` and `Subscription.creditPeriodKey` commit together inside snapshot transactions. On a standalone MongoDB server (local development or `mongodb-memory-server`), transactions are unavailable; the code uses explicit compensation plus `reconcileCreditState()` recovery (with a bounded 5-minute `reconcileLock` claim per intent) instead of silently performing unsafe multi-write updates. If standalone MongoDB is used outside tests, schedule `reconcileCreditState()` periodically (at least every 5 minutes) to finalize interrupted intents. **Production requires MongoDB Atlas or a replica set/sharded cluster** so credit and subscription state are fully atomic.
- Checkout creates a plan snapshot (price, currency, role, features, AI credits) on the subscription; activation verifies the paid payment against that snapshot, enforces checkout TTL, and rejects inactive/role-mismatched plans. Admin manual activation is disabled unless `waivePayment: true` and an audit `reason` are provided explicitly.
- `requireActiveSubscription()`, `requirePremiumFeature(feature)` and `checkAiCredits(cost)` in `middleware/premium.js` are reusable guards with admin bypass; actual credit deduction happens only after a successful server-side premium AI operation and only when `shouldDeductAiCredits(access)` is true (admins are never debited).
- Audit details use an explicit allowlist plus value-based secret scrubbing; payment metadata is sanitized before persistence and audit failures never fail primary business operations. Manual admin activation persists a bounded (300-character), secret-scrubbed `adminJustification` only for admin-only lifecycle actions (`subscription.admin_activated`, `subscription.suspended`); `listAuditLogs()` must remain restricted to admins so this field is never exposed publicly.
- Payment and AI endpoints are protected by a bounded fixed-window in-memory limiter (`middleware/rateLimit.js`) that ignores spoofed `X-Forwarded-For` headers. **Important:** this limiter is per server instance and NOT shared across processes/containers; Redis or another shared atomic counter store is a production requirement before horizontal scaling, otherwise effective limits multiply by instance count.

Seed commands:
- `npm run seed:plans` — non-destructive `$setOnInsert` default-plan initialization; never deletes or overwrites existing plans. Verify `MONGO_URI` before running.
- `npm run seed` — destructive demo seed that clears all 13 collections. Production is always refused; local DB requires `ALLOW_DESTRUCTIVE_SEED=true` (automatic only in `NODE_ENV=test` against a local/in-memory DB); non-local staging/Atlas databases additionally require `CONFIRM_DESTRUCTIVE_DB=<exact database name>`.

New backend-only env variables (see `.env.example`): `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_IS_LIVE=false`, `FRONTEND_URL`, `BACKEND_URL`, optional rate-limit overrides, `ALLOW_DESTRUCTIVE_SEED` and `CONFIRM_DESTRUCTIVE_DB`.

## Notes

- Employer accounts start with `verificationStatus: pending`; an admin can verify them through `/admin/employers/:id/verify`.
- Uploaded CV PDFs are stored in `server/uploads/`; private applicant CVs are served only through the authorised `/api/users/applications/:id/resume` endpoint (do not expose raw `/uploads/` links in employer APIs).
- Run `npm test` in `server/` to execute the full suite; all Gemini tests use a mocked client and consume no live API quota.
