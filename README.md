# Freshers Check-In

One QR code. Every student scans it with any normal scanner (phone camera, Google Lens), and gets a unique number — `001`, `002`, `003` … — in the order they scanned. Scanning again shows the same number instead of a new one.

No app to install. It's a web page.

---

## How it works

```
Student scans QR
      ↓
Phone browser opens https://your-app.onrender.com
      ↓
Page creates a device ID (localStorage + cookie) and sends it to the server
      ↓
Server: seen this device?  →  yes: show the same number
                              no : hand out the next number
```

The number counter lives in MongoDB and is incremented atomically, so even if 500 students scan in the same second, no two ever get the same number and no number is skipped.

---

## Setup

Three free accounts, about 20 minutes. No coding.

### 1. MongoDB Atlas (the database)

1. Sign up at <https://www.mongodb.com/cloud/atlas/register>
2. Create a free **M0** cluster. Any region near you is fine.
3. **Database Access** → *Add New Database User*. Username + password — write the password down, you need it in a moment. Role: *Read and write to any database*.
4. **Network Access** → *Add IP Address* → **Allow access from anywhere** (`0.0.0.0/0`). Render's servers don't have a fixed IP, so this is required.
5. **Database** → *Connect* → *Drivers* → copy the connection string. It looks like:

   ```
   mongodb+srv://myuser:<password>@cluster0.abcde.mongodb.net/?retryWrites=true&w=majority
   ```

   Replace `<password>` with your actual password. If the password has symbols like `@` or `#`, URL-encode them (`@` → `%40`).

### 2. GitHub (so Render can fetch the code)

1. Create a repo at <https://github.com/new> — name it `freshers-checkin`, keep it **Private**.
2. Upload these files (*Add file → Upload files*, drag them all in, then *Commit*):

   ```
   server.js
   package.json
   README.md
   .gitignore
   .env.example
   public/index.html
   public/admin.html
   ```

   Keep `index.html` and `admin.html` inside a folder called `public`.

### 3. Render (the hosting)

1. Sign up at <https://render.com> with your GitHub account.
2. *New* → **Web Service** → pick your repo.
3. Settings:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance type:** Free
4. **Environment** → add these variables:

   | Key | Value |
   |---|---|
   | `MONGODB_URI` | the Atlas string from step 1 |
   | `DB_NAME` | `freshers` |
   | `ADMIN_KEY` | a long random string you invent |
   | `NUMBER_PADDING` | `3` |

5. Deploy. You'll get a URL like `https://freshers-checkin.onrender.com`. Open it — you should get number `001`.

### 4. Make the QR code

Go to `https://your-app.onrender.com/admin.html`, enter your `ADMIN_KEY`, scroll to the QR section, hit **Generate**, then **Download PNG**.

Print it big. A3 minimum for a gate, and put up several copies so the queue splits instead of bunching at one poster.

### 5. Reset before the real event

Your test scans are in the database. Clear them the morning of the event:

```
POST https://your-app.onrender.com/api/admin/reset?key=YOUR_ADMIN_KEY&confirm=YES
```

Easiest way from a phone or laptop — open the browser console on the admin page and run:

```js
fetch('/api/admin/reset?key=YOUR_ADMIN_KEY&confirm=YES', { method: 'POST' })
  .then(r => r.json()).then(console.log)
```

Counter goes back to zero, next student gets `001`.

---

## During the event

Keep `/admin.html` open on a laptop at the desk. It shows:

- total checked in, live
- how many in the last 15 minutes (tells you if the queue is moving)
- the most recent numbers
- **Download CSV** — number, timestamp, device id — for your attendance records

---

## Two things to know before event day

**Render's free tier sleeps.** After 15 minutes of no traffic it shuts down, and the next request takes ~30–50 seconds to wake it. The page retries automatically so a student won't see an error, just a longer spinner — but the first few will wait. Fix: open the site yourself ~10 minutes before doors open and keep the admin page loaded, which keeps it awake. If 3500 students is a hard deadline, Render's paid tier (~$7/month, cancel after) removes both the sleeping and the tighter free-tier limits. For one event that's worth it.

**Device ID is not tamper-proof.** You chose this deliberately, and for an attendance count it's the right trade: nothing to type, one tap, queue keeps moving. But a student who clears their browser data or opens incognito can get a second number. So treat the final count as "very close" rather than audited. If someone later needs it to be exact, the fix is asking for a roll number on the page — say the word and I'll add it.

---

## Running it on your own laptop first (optional)

```bash
npm install
cp .env.example .env     # then edit .env with your Atlas string
node -r dotenv/config server.js
```

Open <http://localhost:3000>. Note that this only works on your own machine — students' phones can't reach your laptop, which is why it has to be hosted.
