# QMS Personal Authentication Setup

This document describes the first Staff and Super Admin authentication endpoints.

## Routes

| Method | Route | Access | Purpose |
|---|---|---|---|
| GET | `/api/su/setup-status` | Public | Indicates whether the first Super Admin still needs to be created |
| POST | `/api/su/setup` | One-time setup key | Creates the first Super Admin only when the table is empty |
| POST | `/api/su/login` | Public | Super Admin login |
| GET | `/api/su/me` | Super Admin session | Current Super Admin profile |
| POST | `/api/su/logout` | Super Admin session | Revokes the current session |
| POST | `/api/staff/login` | Public | Staff login |
| GET | `/api/staff/me` | Staff session | Current Staff profile and active Counter assignments |
| POST | `/api/staff/logout` | Staff session | Revokes the current session |

## Session controls

- Session IDs are 256-bit random values. Only their SHA-256 hashes are stored in D1.
- Production cookies use the `__Host-` prefix, `Secure`, `HttpOnly`, `SameSite=Strict`, and `Path=/`.
- Local HTTP development uses equivalent non-`__Host-` cookie names because the `Secure` requirement is not available on ordinary local HTTP.
- Staff sessions have an 8-hour absolute lifetime and 30-minute idle timeout.
- Super Admin sessions have a 4-hour absolute lifetime and 15-minute idle timeout.
- Last-seen timestamps are written at most once every five minutes per active session.
- Logout revokes the server-side session; clearing the browser cookie alone is not treated as revocation.
- Mutating authentication endpoints require a same-origin `Origin` header.
- Login failures are throttled by a hash of the account identifier in D1 (5 failed attempts in a 15-minute window, followed by a 15-minute lockout).
- IP-level throttling uses Cloudflare's Rate Limiting binding at 10 login requests per minute per key. The binding keeps the IP-based counters at Cloudflare's edge; the application does not persist IP addresses in D1. Cloudflare documents this binding as approximate and region-local, so the D1 account lockout remains the second control.

## Password storage

Passwords are stored using PBKDF2-HMAC-SHA256 with a unique 16-byte salt, 600,000 iterations and a 256-bit derived value. The encoded hash includes its algorithm and work factor. Plaintext passwords are never stored or logged.

**Cloudflare Free CPU consideration:** Workers Free currently provides a 10 ms CPU limit per request. Password derivation is intentionally more expensive than normal API handling. Verify the actual CPU time of setup and login on a deployed Worker before relying on this implementation under the Free limit. If it exceeds the limit, do not silently lower the work factor; use a Worker plan with a suitable CPU limit or move password verification to a managed identity provider. Cloudflare documents the Workers CPU limit and Web Crypto support; OWASP documents password-storage work factors.

## Local first-Super-Admin setup

1. Apply the migration:

   ```cmd
   npm run db:local
   ```

2. Generate a random setup key in Windows CMD:

   ```cmd
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

3. Create a project-root file named `.dev.vars` (it is ignored by Git):

   ```text
   SUPER_ADMIN_SETUP_KEY=PASTE_THE_GENERATED_RANDOM_VALUE_HERE
   ```

4. Start the local Worker:

   ```cmd
   npm run dev
   ```

5. Check whether setup is required:

   ```cmd
   curl.exe http://localhost:5173/api/su/setup-status
   ```

6. Create the first Super Admin. Replace the placeholders with your own values; do not share the password or setup key:

   ```cmd
   curl.exe -i -X POST http://localhost:5173/api/su/setup ^
     -H "Origin: http://localhost:5173" ^
     -H "Content-Type: application/json" ^
     -H "X-Setup-Key: YOUR_SETUP_KEY" ^
     -d "{\"username\":\"YOUR_ADMIN_USERNAME\",\"display_name\":\"YOUR_DISPLAY_NAME\",\"password\":\"YOUR_UNIQUE_PASSWORD_AT_LEAST_12_CHARACTERS\"}"
   ```

7. Verify that `setup_required` is now `false`:

   ```cmd
   curl.exe http://localhost:5173/api/su/setup-status
   ```

8. Log in and save the cookie jar outside the project directory:

   ```cmd
   curl.exe -i -c "%TEMP%\qms-su-cookies.txt" -X POST http://localhost:5173/api/su/login ^
     -H "Origin: http://localhost:5173" ^
     -H "Content-Type: application/json" ^
     -d "{\"username\":\"YOUR_ADMIN_USERNAME\",\"password\":\"YOUR_UNIQUE_PASSWORD\"}"
   ```

9. Verify the session:

   ```cmd
   curl.exe -b "%TEMP%\qms-su-cookies.txt" http://localhost:5173/api/su/me
   ```

10. Log out:

   ```cmd
   curl.exe -i -b "%TEMP%\qms-su-cookies.txt" -X POST http://localhost:5173/api/su/logout -H "Origin: http://localhost:5173"
   ```

The first Super Admin setup endpoint is permanently closed as soon as one Super Admin exists. Remove the local setup key from `.dev.vars` after local setup. For the remote Worker, configure a separate secret with `npx wrangler secret put SUPER_ADMIN_SETUP_KEY`, perform the one-time setup after deployment, and then delete that secret. The Worker Rate Limiting binding uses namespace ID `16012026` in `wrangler.jsonc`; choose another unused positive integer if this namespace ID is already used by another Worker in your Cloudflare account.

## Staff login testing

The existing demo Staff account was intentionally disabled during migration `0003` because it has no password hash. Staff login will return the same generic invalid-credentials response until a Super Admin creates or enables a Staff account and assigns a password through the forthcoming Super Admin management API.
