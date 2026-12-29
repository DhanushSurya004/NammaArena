# NammaArena email and sign-in provider setup

## Free Mailjet email

1. Create a Mailjet account and stay on the Free plan. It currently includes 200 emails per day and 6,000 per month.
2. In Mailjet, open **Account settings → Senders & Domains → Add a Sender Address**. Add an email address you can access and confirm Mailjet's verification email.
3. Open **API Key Management** and copy the public API key and secret key. Keep both private.
4. In the Vercel project `nammaarena-api`, add these Production variables:
   - `MAILJET_API_KEY` — the public API key.
   - `MAILJET_SECRET_KEY` — the secret API key; keep it server-side and do not use a `VITE_` name.
   - `EMAIL_FROM` — the verified address in `NammaArena <your-verified-email@example.com>` format.
5. Redeploy the API. New accounts receive a 6-digit code; entry review and fixture emails use the same sender.

Mailjet allows sender-address verification without adding a sending domain, but it warns that free email senders such as Gmail can have lower deliverability. For better delivery later, use a domain you own and authenticate it.

## WhatsApp notifications

1. In Meta for Developers, create an app with the **Connect with customers through WhatsApp** use case.
2. In WhatsApp API Setup, connect a WhatsApp Business account and note the **Phone number ID**. Send a test message to a number you control.
3. Create and get approval for two English (`en_US`) utility templates with these body texts:
   - Template `nammaarena_entry_review`: `Your entry {{1}} for {{2}} was {{3}}.`
   - Template `nammaarena_fixtures_ready`: `Fixtures for {{1}} are ready: {{2}}`
4. Create a production access token with the WhatsApp messaging permission. In Vercel, add:
   - `WHATSAPP_ACCESS_TOKEN`
   - `WHATSAPP_PHONE_NUMBER_ID`
   - `WHATSAPP_API_VERSION` (use the supported Graph API version shown in Meta)
   - `WHATSAPP_APPROVAL_TEMPLATE=nammaarena_entry_review`
   - `WHATSAPP_FIXTURES_TEMPLATE=nammaarena_fixtures_ready`
5. Redeploy the API. Players must enter an international phone number and opt in to updates. WhatsApp sends are skipped for accounts without that opt-in.

## Google sign-in

Google sign-in uses Google's Identity Services credential flow, so it does not use a redirect callback URL or client secret.

1. In Google Cloud Console, select the project for NammaArena and open **Google Auth Platform**.
2. Complete the branding and audience setup. Set the app name to `NammaArena`, choose **External** if prompted, and add your account as a test user while the app is in testing.
3. Under **Clients**, create an OAuth client with application type **Web application**.
4. Add these **Authorized JavaScript origins** (no paths):
   - `https://namma-arena-iota.vercel.app`
   - `http://localhost:5173`
   Leave **Authorized redirect URIs** empty.
5. Copy the generated Client ID. Set it as `VITE_GOOGLE_CLIENT_ID` in the Vercel frontend project and `GOOGLE_CLIENT_ID` in the Vercel API project. Use the same Client ID for both.
6. For local development, put `VITE_GOOGLE_CLIENT_ID=<client-id>` in `manager/.env.local` and `GOOGLE_CLIENT_ID=<client-id>` in `manager/server/.env`.
7. Redeploy the frontend and API after setting their variables.

The app creates Google-only accounts as player/captain accounts. Google sign-in can also link a Google identity to an existing account with the same verified email.

## Apple and X sign-in

These providers are not wired into the app yet.

- Apple web sign-in needs an Apple Developer account, a primary App ID with Sign in with Apple enabled, a Services ID, Team ID, Key ID, and private key.
- X needs an app with OAuth 2.0 enabled and a client ID and secret.

WhatsApp Cloud API in this setup sends opt-in notifications. WhatsApp OTP sign-in is a separate flow and needs an approved authentication template; it is not the same as Google/Apple/X OAuth.
