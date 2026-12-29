# NammaArena

NammaArena is a tournament manager for sports and esports, with account roles, tournament setup, team/player registration, fixtures, and live match scoring.

## Local setup

Requirements: Node.js 20.19+ or 22.12+, npm, and a running MongoDB instance.

1. Install the frontend dependencies from this folder:

   ```powershell
   npm install
   ```

2. Install the API dependencies:

   ```powershell
   npm --prefix server install
   ```

3. Copy `server/.env.example` to `server/.env`. Keep the local MongoDB URL and replace `JWT_SECRET` with a private random string of at least 32 characters.

4. Open two terminals in this folder and run:

   ```powershell
   npm run dev:api
   ```

   ```powershell
   npm run dev
   ```

   Open the Vite URL shown in the second terminal. Vite forwards `/api` requests to the local API.

## Deploy to Vercel

Deploy the frontend and API as two Vercel projects from this same GitHub repository. This keeps the Vite site and Express API independently configurable.

1. Create a MongoDB Atlas cluster and database user. In Atlas Network Access, allow connections from Vercel (for a beginner setup, `0.0.0.0/0` permits connections from any IP; use a strong database password). Copy the Atlas connection string and replace its password and database name.
2. In Vercel, import `DhanushSurya004/NammaArena` twice.
3. Frontend project: set **Root Directory** to `manager`, Framework Preset to **Vite**, Build Command to `npm run build`, and Output Directory to `dist`. Add `VITE_API_URL` with the full API project URL, for example `https://nammaarena-api.vercel.app` (no trailing slash).
4. API project: set **Root Directory** to `manager/server`. Vercel detects the Express app exported by `src/app.js`. Add these environment variables for Production (and Preview if needed):
   - `MONGODB_URI` — your MongoDB Atlas connection string.
   - `JWT_SECRET` — a private random string with at least 32 characters.
   - `JWT_EXPIRES_IN` — `30d` so users stay signed in on this device between visits.
   - `CLIENT_ORIGIN` — the exact frontend URL, such as `https://nammaarena.vercel.app`.
   - `MAILJET_API_KEY` and `MAILJET_SECRET_KEY` — Mailjet API credentials for signup verification and tournament emails. The free plan currently allows 200 emails per day and 6,000 per month.
   - `EMAIL_FROM` — an email sender address verified in Mailjet, for example `NammaArena <your-verified-email@gmail.com>`. Free email addresses can have lower delivery rates.
   - `RESEND_API_KEY` — optional fallback if Mailjet credentials are unset. Resend's testing sender only reaches the account owner's email until a domain is verified.
   - `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` — Meta WhatsApp Cloud API credentials. Leave unset to skip WhatsApp delivery while email notifications still work.
   - `WHATSAPP_API_VERSION` — a supported Graph API version, such as `v23.0`.
   - `WHATSAPP_APPROVAL_TEMPLATE` and `WHATSAPP_FIXTURES_TEMPLATE` — approved `en_US` WhatsApp template names. Their body variables must be `{{1}} entry name, {{2}} tournament name, {{3}} status` for review; and `{{1}} tournament name, {{2}} fixture URL` for fixtures.
5. Deploy the API first, copy its URL into `VITE_API_URL` in the frontend project, then deploy the frontend. If you change an environment variable later, redeploy that project.
6. Open the frontend URL and try account registration, sign-in, and the public tournament pages. After signing in, choose player or organizer mode. Any signed-in account can use either mode.

The deployed match page refreshes score data every three seconds so viewers see score changes without manual reload. Local development keeps the Socket.IO live connection. This Vercel setup does not run the persistent Socket.IO server from `server/src/server.js`; use a persistent Node host for Socket.IO fan-out if you later need instant push updates across Vercel instances.

Never put MongoDB credentials or JWT secrets in `VITE_*` variables; Vite exposes those values to everyone who visits the site.

## Authentication API

- `POST /api/auth/register` — create an account with player access.
- `POST /api/auth/login` — verify credentials and return a JWT.
- `POST /api/auth/verify-email` — verify a 6-digit signup code and return a JWT.
- `POST /api/auth/resend-verification` — send another signup code.
- `GET /api/auth/me` — return the current user; requires `Authorization: Bearer <token>`.
- `POST /api/auth/enable-organizer` — enable organizer mode for the signed-in account.
- `GET /api/auth/organizer-check` — example role-protected endpoint; organizer JWT required.
- `GET /api/health` — API availability check.
- `POST /api/tournaments` — organizer-only tournament creation. The API validates dates, game, format, score fields, and points settings.
- `GET /api/tournaments/mine` — list tournaments owned by the signed-in organizer.
- `GET /api/tournaments/open` — public list of tournaments accepting registrations.
- `GET /api/tournaments/public` — public browse list for spectators and players.
- `PATCH /api/tournaments/:id/registration-status` — organizer opens or closes registration.
- `POST /api/tournaments/:id/entries` — captain submits a team or solo-player entry.
- `GET /api/entries/mine` — captain lists their registrations and review statuses.
- `GET /api/entries/tournament/:id` — tournament owner reviews entries.
- `PATCH /api/entries/:entryId/review` — tournament owner approves or rejects a pending entry.
- `POST /api/tournaments/:id/fixtures/generate` — organizer builds league rounds or a knockout first round; odd entry counts receive byes.
- `GET /api/tournaments/:id/matches` — public fixtures and match statuses.
- `GET /api/matches/:id` — public match score and event timeline.
- `POST /api/matches/:id/score-events` — organizer adds a configured score update or a cricket ball event.
- `PATCH /api/matches/:id/result` — organizer records a winner or league draw.
- `GET /api/tournaments/:id/standings` — league points table.
- `GET /api/tournaments/:id/bracket` — knockout rounds and bye advances.

Passwords are hashed with bcrypt before saving. Registration, login, and tournament bodies are validated by the API. Protected routes load the current user from MongoDB, and role checks happen on the server. Organizers can use a preset sport/game or enter a custom one and define its score fields without changing code.

Match score changes are sent to Socket.io room `match:<matchId>` as `match:update`. Cricket delivery events retain batter, bowler, runs, extras, wicket, innings, and over/ball sequence.

## Manual verification

1. Register a captain with a valid name, email, and password of at least 8 characters.
2. Confirm you land on the signed-in screen with your saved role.
3. Sign out, then sign back in with the same credentials.
4. Try a short password and a duplicate email; both should show a useful error.
5. Sign in and choose organizer mode; the account should be able to create and manage its own tournaments.
6. Open `http://localhost:5000/api/health` to check the API and MongoDB-backed server are running.
7. The organizer-only endpoint should return `403` for a captain token and `200` for an organizer token.
8. Sign in as an organizer, choose **Create tournament**, and enter a name, sport/game, dates, venue, and scoring rules. The saved tournament should appear in **Your tournaments** with draft status.
9. Open registration on that tournament. Sign in with a captain account and submit a team or solo entry. The organizer can open **Review entries** and approve or reject it.
10. Close registration, review all pending requests, and choose **Generate fixtures**. League rounds should show a bye for an odd entry count; knockout fixtures should auto-advance byes.
11. Open a match and submit score updates. For Cricket, add a delivery with batter, bowler, runs, extras, and optional wicket. Open the same public match URL in another browser tab to see live score updates.
12. Try an end date before the start date, a team with no members, or a duplicate registration; the page/API should reject invalid data.
13. Signup requires a 6-digit code sent by Resend. Verify `RESEND_API_KEY` and `EMAIL_FROM` are set before testing a new account.
14. For a BGMI tournament, register a team of 2, 3, or 4 total players including the captain. The API rejects solo entries or a different teammate count.
15. After approving/rejecting an entry or generating fixtures, check the captain’s inbox. WhatsApp sends only when they opted in and Meta credentials plus approved templates are configured.
