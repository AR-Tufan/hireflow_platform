# Connect HireFlow to MongoDB Atlas

Your project already has all the MongoDB code: Mongoose models live in `server/src/models/` and the API connects through `server/src/config/db.js`.
What was missing was a way to **create the collections/indexes first** and a place for your Atlas connection string. Both are added now.

---

## 1. Prepare Atlas (do this once)

1. Sign in to [MongoDB Atlas](https://www.mongodb.com/atlas) and open your cluster.
2. **Database Access** → **Add New Database User**
   - Authentication: **Password**
   - Password: generate/save a strong one (you need it below)
   - Database User Privileges: **Read and write to any database** (or grant the `readWrite` role on your `hireflow` database)
3. **Network Access** → **Add IP Address**
   - Add your current public IP for development.
   - `0.0.0.0/0` works for quick testing but is not recommended long-term.
4. **Connect** → **Drivers** → **Node.js** → copy the connection string. It looks like:

   ```text
   mongodb+srv://<username>:<password>@cluster0.abc123.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0
   ```

> A database does not need to be pre-created in Atlas — MongoDB creates it on the first write. The setup script below does that write.

---

## 2. Build your `MONGO_URI`

Replace `<username>` and `<password>` with your Atlas user, and **insert the database name right after the host** (before `?`). Use `hireflow` unless you named it differently in Atlas:

```text
mongodb+srv://hari:myPassword123@cluster0.abc123.mongodb.net/hireflow?retryWrites=true&w=majority&appName=Cluster0
```

Important:
- Keep `mongodb+srv://` (not `mongodb://`) for Atlas SRV strings.
- If your password has special characters, URL-encode them: `@` → `%40`, `#` → `%23`, `:` → `%3A`, `/` → `%2F`, etc.
- Do not include literal `<` or `>` in the final string.
- The part after `.mongodb.net/` is your **database name**.

---

## 3. Put the connection string in `.env`

In PowerShell, from the project root:

```powershell
cd E:\HireFlow\server
copy .env.example .env
notepad .env
```

Set these values:

```env
PORT=5000
NODE_ENV=development

# paste your complete Atlas URI here
MONGO_URI=mongodb+srv://hari:myPassword123@cluster0.abc123.mongodb.net/hireflow?retryWrites=true&w=majority&appName=Cluster0

JWT_SECRET=replace-with-a-long-random-secret
JWT_EXPIRES_IN=7d
CLIENT_URL=http://localhost:5173
```

`.env` is already ignored by `.gitignore`, so your credentials will not be committed.

If the frontend needs a custom API URL, create `E:\HireFlow\.env` too:

```env
VITE_API_URL=http://localhost:5000/api
```

---

## 4. Create the database schema (collections + indexes)

From `E:\HireFlow`:

```powershell
npm run setup:db
```

This connects to your Atlas URI and creates the following, **without deleting or inserting any data**:

| Collection | Mongoose model | Key indexes created |
|---|---|---|
| `users` | `User` | `email` (unique), `role + isActive` |
| `companies` | `Company` | `name` (unique), `slug`, `owner` |
| `jobs` | `Job` | `slug`, `company`, `postedBy`, `category`, `jobType`, `location`, `status`, text search |
| `applications` | `Application` | `job + applicant` (unique), `applicant + createdAt`, `employer + status` |
| `interviews` | `Interview` | `application`, `job`, `applicant`, `employer`, `status`, `employer + dateTime` |
| `notifications` | `Notification` | `user`, `isRead`, `user + createdAt` |
| `savedjobs` | `SavedJob` | `user`, `job`, `user + job` (unique) |
| `contactmessages` | `ContactMessage` | `status` |

The command is safe to run again — existing collections/indexes are verified, not recreated destructively.

---

## 5. (Optional) Load demo data

```powershell
npm run seed
```

⚠️ The seed script **deletes all existing documents** in those 8 collections before inserting demo users, companies, jobs, etc. Only run it on a fresh database or when you want to reset it.

Demo logins (password `password123`): `admin@hireflow.test`, `rahim@email.com`, `hr@techbd.com`.

---

## 6. Run the app

Terminal 1 — API:

```powershell
cd E:\HireFlow\server
npm run dev
```

Check `http://localhost:5000` and `http://localhost:5000/api/health`.

Terminal 2 — React frontend:

```powershell
cd E:\HireFlow
npm run dev
```

Open `http://localhost:5173`. In Atlas, **Browse Collections** should now show the collections listed above.

---

## Troubleshooting

| Error / symptom | Fix |
|---|---|
| `MONGO_URI is not set` | You skipped step 3, or `.env` is in the wrong folder. It must be `server/.env`. |
| `Authentication failed` | Wrong username/password, or special characters in the password were not URL-encoded. |
| `Could not connect / Server selection timed out` | Your IP is not in Atlas **Network Access**, or you used `mongodb://` instead of `mongodb+srv://`. |
| `Database not visible in Atlas` | It appears after the first write; run `npm run setup:db` or `npm run seed`. |
| `Index options conflict` | An existing index has different options; review it in Atlas or remove it before re-running setup. |
| CORS error in browser | Make sure `CLIENT_URL` in `server/.env` matches your frontend origin (`http://localhost:5173`). |
