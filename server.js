/**
 * Freshers Check-In — sequential number assignment
 * Node.js + Express + MongoDB
 */

const express = require('express');
const path = require('path');
const { MongoClient } = require('mongodb');

const app = express();
const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.DB_NAME || 'freshers';
const ADMIN_KEY = process.env.ADMIN_KEY || 'change-me';
const PAD = parseInt(process.env.NUMBER_PADDING || '3', 10); // 001, 002, ...

if (!MONGODB_URI) {
  console.error('FATAL: MONGODB_URI is not set. See README.md');
  process.exit(1);
}

app.set('trust proxy', 1);
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let attendees, counters;

async function connect() {
  const client = new MongoClient(MONGODB_URI, { maxPoolSize: 50 });
  await client.connect();
  const db = client.db(DB_NAME);

  attendees = db.collection('attendees');
  counters = db.collection('counters');

  // Unique index is what actually prevents a device getting two numbers.
  await attendees.createIndex({ deviceId: 1 }, { unique: true });
  await attendees.createIndex({ number: 1 });

  await counters.updateOne(
    { _id: 'attendee_number' },
    { $setOnInsert: { seq: 0 } },
    { upsert: true }
  );

  console.log('Connected to MongoDB');
}

const format = (n) => String(n).padStart(PAD, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * POST /api/checkin  { deviceId }
 *
 * Two-phase so we never burn a number on a losing race:
 *   1. Reserve the deviceId (unique index decides the winner).
 *   2. Only the winner increments the counter and claims a number.
 * A loser reads back the winner's number instead.
 */
app.post('/api/checkin', async (req, res) => {
  try {
    const deviceId = String(req.body?.deviceId || '').trim();

    if (!/^[A-Za-z0-9_-]{8,128}$/.test(deviceId)) {
      return res.status(400).json({ ok: false, error: 'Invalid device id' });
    }

    // Fast path — already has a number.
    const existing = await attendees.findOne({ deviceId });
    if (existing && existing.number != null) {
      return res.json({
        ok: true,
        alreadyCheckedIn: true,
        number: format(existing.number),
        raw: existing.number,
      });
    }

    // Phase 1: reserve.
    let iAmTheWinner = false;
    try {
      await attendees.insertOne({
        deviceId,
        number: null,
        createdAt: new Date(),
        ua: String(req.get('user-agent') || '').slice(0, 300),
      });
      iAmTheWinner = true;
    } catch (err) {
      if (err.code !== 11000) throw err; // 11000 = duplicate key
    }

    if (iAmTheWinner) {
      // Phase 2: claim the next number atomically.
      const counter = await counters.findOneAndUpdate(
        { _id: 'attendee_number' },
        { $inc: { seq: 1 } },
        { returnDocument: 'after', upsert: true }
      );
      const seq = (counter.value || counter).seq;

      await attendees.updateOne({ deviceId }, { $set: { number: seq } });

      return res.json({
        ok: true,
        alreadyCheckedIn: false,
        number: format(seq),
        raw: seq,
      });
    }

    // We lost the race. Wait briefly for the winner to fill in the number.
    for (let i = 0; i < 12; i++) {
      await sleep(120);
      const doc = await attendees.findOne({ deviceId });
      if (doc && doc.number != null) {
        return res.json({
          ok: true,
          alreadyCheckedIn: true,
          number: format(doc.number),
          raw: doc.number,
        });
      }
    }

    return res.status(503).json({ ok: false, error: 'Please try again' });
  } catch (err) {
    console.error('checkin error:', err);
    return res.status(500).json({ ok: false, error: 'Server error' });
  }
});

// --- Admin ---------------------------------------------------------------

function requireAdmin(req, res, next) {
  const key = req.query.key || req.get('x-admin-key');
  if (key !== ADMIN_KEY) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }
  next();
}

app.get('/api/admin/stats', requireAdmin, async (req, res) => {
  const total = await attendees.countDocuments({ number: { $ne: null } });
  const recent = await attendees
    .find({ number: { $ne: null } }, { projection: { _id: 0, number: 1, createdAt: 1 } })
    .sort({ number: -1 })
    .limit(15)
    .toArray();

  const last15min = await attendees.countDocuments({
    number: { $ne: null },
    createdAt: { $gte: new Date(Date.now() - 15 * 60 * 1000) },
  });

  res.json({
    ok: true,
    total,
    last15min,
    recent: recent.map((r) => ({ number: format(r.number), at: r.createdAt })),
  });
});

app.get('/api/admin/export.csv', requireAdmin, async (req, res) => {
  const rows = await attendees
    .find({ number: { $ne: null } })
    .sort({ number: 1 })
    .toArray();

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="attendance.csv"');
  res.write('number,checked_in_at,device_id\n');
  for (const r of rows) {
    res.write(`${format(r.number)},${r.createdAt.toISOString()},${r.deviceId}\n`);
  }
  res.end();
});

// Danger: wipes everything. Use only when testing before the event.
app.post('/api/admin/reset', requireAdmin, async (req, res) => {
  if (req.query.confirm !== 'YES') {
    return res.status(400).json({ ok: false, error: 'Add ?confirm=YES' });
  }
  await attendees.deleteMany({});
  await counters.updateOne({ _id: 'attendee_number' }, { $set: { seq: 0 } });
  res.json({ ok: true, message: 'Reset complete' });
});

app.get('/healthz', (req, res) => res.send('ok'));

connect()
  .then(() => app.listen(PORT, () => console.log(`Listening on ${PORT}`)))
  .catch((err) => {
    console.error('Startup failed:', err);
    process.exit(1);
  });
