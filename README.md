# Household — MVP 1 web app

A single web app (no server) for cupboard stock, fridge and the shopping list.
Data stays on the phone. Gemini reads receipts and estimates usage for new items.

## Files
| File | What |
|---|---|
| `index.html` | Page + styles |
| `app.js` | Screens, storage (on the phone), actions |
| `logic.js` | Usage / run-out prediction, fridge expiry, trip planning, calendar file |
| `gemini.js` | Gemini calls (receipt reading, item estimates) |
| `manifest.webmanifest`, `icon-*.png` | Home Screen name and icon |
| `tests/logic.test.js` | `node --test webapp/tests/logic.test.js` |

## 1. Put it online (free, HTTPS) — GitHub Pages
1. Sign in at github.com → **+** → **New repository** → name `household` → **Public** → Create.
   (Free GitHub Pages needs a public repo. Only the code is public — no data, no API key.)
2. On the new repo page: **uploading an existing file** → drag in everything inside this `webapp` folder
   (`index.html`, `app.js`, `logic.js`, `gemini.js`, `manifest.webmanifest`, `icon-180.png`, `icon-512.png`) → **Commit changes**.
3. **Settings → Pages** → Source: **Deploy from a branch** → Branch **main**, folder **/ (root)** → **Save**.
4. Wait 1–2 minutes. The address is `https://<your-github-name>.github.io/household/`.

Alternative: **app.netlify.com/drop** → drag the `webapp` folder → you get an https address (create a free account so it doesn't expire).

## 2. Install on iPhone
1. Open the address in **Safari**.
2. **⋯ → Share → Add to Home Screen** → keep **Open as Web App** on → **Add**.
3. Open it from the Home Screen icon (not from Safari — the icon version has its own storage).

## 3. First run
1. **More** → people, shopping day, paste Gemini key → **Save settings** → **Test connection** (should say ✓ Works).
2. **Stock → ＋ Add** → tap what you have, set pack size / count / how full → Save. Same for **Fridge**.
3. After your next shop: **＋ Scan receipt** → photos → **Read receipt** → fix orange fields → **Save to stock**.
4. When something runs out: **Stock → item → Finished**. This is what teaches the app your real usage.

## Updating the app
Upload the changed files to the same repo (same names) → wait a minute → close and reopen the app.
Your data is not affected by updates.

## Known limits (MVP 1)
- No notifications when the app is closed. Use **Home → Add trip to Calendar** for an alert, or just open the app before shopping.
- Data is on one phone. Use **More → Export backup** now and then.
- Receipts are sent to Google Gemini (free tier data may be used to improve Google's products).
