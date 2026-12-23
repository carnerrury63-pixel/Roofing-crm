# Email from Gmail or Outlook, and signing in with it: one-time setup

The same Google and Microsoft app keys do two jobs:

- **Sign in with Google / Microsoft.** Each person accepts their invite by signing in with their work email and
  tapping Allow. That's their CRM sign-in from then on (their password stops working; owners keep theirs as a
  backup). The CRM checks about every 15 minutes that the account is still on. When a company shuts off a rep's
  email account, the rep is signed out of the CRM within about 15 minutes: one lockout.
- **Sending.** Estimates, agreements and updates a person sends go from their own address. Anything else goes from
  the company mailbox connected in Settings → Email, if there is one.

Each company clicks **Settings → Email → Connect Gmail** (or Outlook), signs in, and taps Allow. After that,
quotes, agreements and every approved Outbox email go out from that company's own address. It's free. The CRM
asks for **send-only** permission: it can't read anyone's email.

Before anyone can connect, RooferPrime needs its own free "app keys" from Google and Microsoft. This is done
once, by the RooferPrime owner, not by each customer.

## 1. The locking key (2 minutes)

The CRM stores each company's Gmail/Outlook permission locked. The key to unlock it lives only in Vercel.

1. Make a long random password. On an iPhone: Settings → Passwords → + , tap the password box and pick
   **Strong Password** (20 characters, like `abcdef-ghijkl-mnopqr`). Copy it. (On a Mac, `openssl rand -base64 32`
   also works.) Don't save it anywhere else; it only needs to live in Vercel.
2. In Vercel, open the project, then **Settings → Environment Variables**, and add `MAIL_TOKEN_KEY` with that value.
   Mark it Sensitive.
3. Never change it later, or every company will have to connect again.

Do this on **both** projects (roofing-crm and generations-crm), each with its own value.

## 2. Google (Gmail) — free

1. Go to console.cloud.google.com and create a project named RooferPrime.
2. **APIs & Services → Library**: turn on the **Gmail API**.
3. **APIs & Services → OAuth consent screen**: choose External; app name RooferPrime; your support email.
   Add the scope `https://www.googleapis.com/auth/gmail.send` (plus openid, email, profile).
4. **Credentials → Create credentials → OAuth client ID → Web application.** Add these redirect URLs:
   - `https://roofing-crm-sigma.vercel.app/api/mail/callback/google`
   - `https://generations-crm.vercel.app/api/mail/callback/google`
5. Copy the Client ID and Client secret into Vercel as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
6. On the consent screen page, set **Publishing status** to **In production** (not Testing). In Testing, Google
   signs everyone out every 7 days.
7. Until Google reviews the app, people see a "Google hasn't verified this app" screen (tap Advanced, then
   continue), and up to 100 people can connect. Submit for verification on the consent screen page; Google's
   review for send-only usually takes a few business days. It's free.

## 3. Microsoft (Outlook / Microsoft 365) — free

1. Go to entra.microsoft.com → **App registrations → New registration**. Name RooferPrime. Who can use it:
   "Accounts in any organizational directory and personal Microsoft accounts".
2. Redirect URI (Web):
   - `https://roofing-crm-sigma.vercel.app/api/mail/callback/microsoft`
   - `https://generations-crm.vercel.app/api/mail/callback/microsoft`
3. **API permissions → Add → Microsoft Graph → Delegated**: `Mail.Send`, `User.Read`, `offline_access`.
4. **Certificates & secrets → New client secret.** Copy the value.
5. In Vercel add `MICROSOFT_CLIENT_ID` (the Application ID) and `MICROSOFT_CLIENT_SECRET`.

Some company Microsoft accounts only let an IT admin approve new apps. If a rep sees "Need admin approval", their
IT admin approves RooferPrime once for the whole company.

## 4. Redeploy

After adding the variables, redeploy each project. Then Settings → Email shows working Connect buttons.

## How sending works

- Email waits in the Outbox until approved (or the company's send rule says it goes by itself).
- Approving sends it right away. A regular run every 10 minutes sends anything else that's approved.
- Only email approved **after** the mailbox was connected goes by itself, so connecting never sends an old
  backlog. Older messages go when someone presses **Send now**.
- Failed sends retry up to 3 times, then stop with the reason shown. A turned-down address stops at once.
- If the owner removes the permission in their Google or Microsoft account, Settings → Email says so.

Tests run against a stand-in for Google and Microsoft (`tools/pressure-test/mail-sim.mjs`); nothing real is sent.
