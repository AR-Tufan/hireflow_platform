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
| GET | `/jobs/:id/ranking` | owner/admin | Candidates ranked by match score |

Create-job fields (matching the UI): `title`, `category`, `jobType`, `location`, `salary` (or `salaryRange`), `skills` (array or comma string), `description`, `responsibilities`, `requirements`, `applicationDeadline`, `status`.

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

## Notes

- Employer accounts start with `verificationStatus: pending`; an admin can verify them through `/admin/employers/:id/verify`.
- Uploaded CV PDFs are stored in `server/uploads/` (served at `/uploads/<file>`); the saved path and file metadata live in the user's `resume` subdocument.
