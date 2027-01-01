const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const ROOT_DIR = path.join(__dirname, '..');

// Load local .env if present (never overrides real Render/host env vars)
(function loadLocalEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
})();

const DATABASE_URL = (process.env.DATABASE_URL || '').trim();
const isPostgres = DATABASE_URL.length > 0;
const READ_ONLY_MODE = !['false', '0', 'no', 'off'].includes(
  String(process.env.READ_ONLY_MODE ?? 'true').trim().toLowerCase()
);
let dbInitialized = false;

function assertWritable() {
  if (READ_ONLY_MODE && dbInitialized) {
    throw new Error('Database is locked in read-only showcase mode.');
  }
}

let pool = null;
let sqlite = null;

if (isPostgres) {
  const { Pool } = require('pg');
  const isLocalPg = /localhost|127\.0\.0\.1/i.test(DATABASE_URL);
  pool = new Pool({
    connectionString: DATABASE_URL,
    ssl: isLocalPg ? false : { rejectUnauthorized: false },
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
  });
} else {
  const { DatabaseSync } = require('node:sqlite');
  const DATA_DIR = process.env.DATA_DIR || path.join(ROOT_DIR, 'data');
  const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'foodbees.db');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  sqlite = new DatabaseSync(DB_PATH);
  sqlite.exec('PRAGMA journal_mode = WAL;');
  sqlite.exec('PRAGMA foreign_keys = ON;');
}

function toPgSql(sql) {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

async function queryAll(sql, params = []) {
  if (isPostgres) {
    const res = await pool.query(toPgSql(sql), params);
    return res.rows;
  }
  return sqlite.prepare(sql).all(...params);
}

async function queryOne(sql, params = []) {
  const rows = await queryAll(sql, params);
  return rows[0] || null;
}

async function execute(sql, params = []) {
  assertWritable();
  if (isPostgres) {
    const res = await pool.query(toPgSql(sql), params);
    return { changes: res.rowCount || 0 };
  }
  const info = sqlite.prepare(sql).run(...params);
  return { changes: Number(info.changes || 0) };
}

async function insertReturningId(sql, params = []) {
  assertWritable();
  const row = await queryOne(sql, params);
  return row ? Number(row.id) : null;
}

async function execDDL(sql) {
  assertWritable();
  if (isPostgres) {
    await pool.query(sql);
  } else {
    sqlite.exec(sql);
  }
}

async function saveFile({ id, kind, mimeType, originalName = '', buffer }) {
  assertWritable();
  const fileId = id || `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${path.extname(originalName || '').toLowerCase() || (kind === 'nid' ? '.pdf' : '.jpg')}`;
  const nowIso = new Date().toISOString();
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);

  if (isPostgres) {
    await pool.query(
      `INSERT INTO files (id, kind, mime_type, original_name, data, size_bytes, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING`,
      [fileId, kind, mimeType, originalName, buf, buf.length, nowIso]
    );
  } else {
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO files (id, kind, mime_type, original_name, data, size_bytes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(fileId, kind, mimeType, originalName, new Uint8Array(buf), buf.length, nowIso);
  }
  return fileId;
}

async function getFile(id, kind) {
  if (!id) return null;
  const row = await queryOne(
    'SELECT id, kind, mime_type, original_name, data, size_bytes FROM files WHERE id = ? AND kind = ?',
    [path.basename(id), kind]
  );
  if (!row) return null;
  return {
    ...row,
    data: Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data),
  };
}

async function deleteFile(id) {
  assertWritable();
  if (!id || id.startsWith('sample-')) return;
  await execute('DELETE FROM files WHERE id = ?', [path.basename(id)]);
}

function buildSamplePdfBuffer(labelText) {
  const safeText = String(labelText).replace(/[()\\]/g, '');
  const stream = `BT /F1 18 Tf 50 740 Td (FoodBees NID Verification Document - Demo Sample) Tj 0 -32 Td /F1 13 Tf (${safeText}) Tj 0 -24 Td (Bangladesh National Identity Card Copy - For Admin Review) Tj 0 -24 Td (Uploaded via FoodBees Web Platform) Tj ET`;
  const pdf = [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(stream, 'utf8')} >> stream\n${stream}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    'xref',
    '0 6',
    '0000000000 65535 f ',
    '0000000009 00000 n ',
    '0000000058 00000 n ',
    '0000000115 00000 n ',
    '0000000241 00000 n ',
    `0000000${String(295 + Buffer.byteLength(stream, 'utf8')).padStart(3, '0')} 00000 n `,
    'trailer << /Size 6 /Root 1 0 R >>',
    'startxref',
    String(365 + Buffer.byteLength(stream, 'utf8')),
    '%%EOF',
  ].join('\n');
  return Buffer.from(pdf, 'utf8');
}

function isoHoursFromNow(hours) {
  return new Date(Date.now() + hours * 3600 * 1000).toISOString();
}

async function initSchema() {
  const pk = isPostgres ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const bin = isPostgres ? 'BYTEA' : 'BLOB';

  const statements = [
    `CREATE TABLE IF NOT EXISTS admins (
      id ${pk},
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL DEFAULT 'FoodBees Admin',
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('nid', 'photo')),
      mime_type TEXT NOT NULL,
      original_name TEXT NOT NULL DEFAULT '',
      data ${bin} NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS users (
      id ${pk},
      role TEXT NOT NULL CHECK (role IN ('donor', 'volunteer')),
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL DEFAULT '',
      organization TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL UNIQUE,
      area TEXT NOT NULL DEFAULT 'Bashundhara R/A',
      address TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      motivation TEXT NOT NULL DEFAULT '',
      avatar_path TEXT NOT NULL DEFAULT '',
      nid_path TEXT NOT NULL DEFAULT '',
      verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'approved', 'rejected')),
      rejection_reason TEXT NOT NULL DEFAULT '',
      verified_by INTEGER REFERENCES admins(id) ON DELETE SET NULL,
      verified_at TEXT,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS donations (
      id ${pk},
      donor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('cooked_food', 'dry_food', 'clothes', 'other')),
      quantity_desc TEXT NOT NULL,
      estimated_servings INTEGER NOT NULL DEFAULT 10,
      pickup_address TEXT NOT NULL,
      area TEXT NOT NULL,
      contact_phone TEXT NOT NULL,
      cooked_at TEXT,
      expires_at TEXT NOT NULL,
      hygiene_notes TEXT NOT NULL DEFAULT '',
      photo_path TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'picked_up', 'conserved', 'distributed', 'cancelled')),
      volunteer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      claimed_at TEXT,
      picked_up_at TEXT,
      conservation_notes TEXT NOT NULL DEFAULT '',
      conserved_at TEXT,
      distribution_location TEXT NOT NULL DEFAULT '',
      people_served INTEGER NOT NULL DEFAULT 0,
      distribution_notes TEXT NOT NULL DEFAULT '',
      distributed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS donation_events (
      id ${pk},
      donation_id INTEGER NOT NULL REFERENCES donations(id) ON DELETE CASCADE,
      actor_role TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      status TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS contact_messages (
      id ${pk},
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT 'General Inquiry',
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'resolved')),
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('admin', 'donor', 'volunteer')),
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS idx_users_role_status ON users(role, verification_status)',
    'CREATE INDEX IF NOT EXISTS idx_donations_status ON donations(status)',
    'CREATE INDEX IF NOT EXISTS idx_donations_donor ON donations(donor_id)',
    'CREATE INDEX IF NOT EXISTS idx_donations_volunteer ON donations(volunteer_id)',
    'CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)',
  ];

  for (const stmt of statements) {
    await execDDL(stmt);
  }
}

async function seedIfEmpty() {
  const row = await queryOne('SELECT COUNT(*) AS cnt FROM admins');
  if (Number(row?.cnt || 0) > 0) return;

  const nowIso = new Date().toISOString();
  const adminPass = process.env.ADMIN_DEFAULT_PASSWORD || 'admin123';
  const adminHash = bcrypt.hashSync(adminPass, 10);

  const adminId = await insertReturningId(
    'INSERT INTO admins (username, password_hash, full_name, created_at) VALUES (?, ?, ?, ?) RETURNING id',
    ['admin', adminHash, 'FoodBees Coordinator', nowIso]
  );

  const donorHash = bcrypt.hashSync('donor123', 10);
  const volHash = bcrypt.hashSync('volunteer123', 10);

  const nid1 = await saveFile({
    id: 'sample-donor-rahim.pdf',
    kind: 'nid',
    mimeType: 'application/pdf',
    originalName: 'rahim-nid.pdf',
    buffer: buildSamplePdfBuffer('Holder: Rahim Uddin | NID: 1989269104821'),
  });
  const nid2 = await saveFile({
    id: 'sample-donor-greenleaf.pdf',
    kind: 'nid',
    mimeType: 'application/pdf',
    originalName: 'farzana-nid.pdf',
    buffer: buildSamplePdfBuffer('Holder: Farzana Kabir | NID: 1991269205912'),
  });
  const nid3 = await saveFile({
    id: 'sample-donor-nadia.pdf',
    kind: 'nid',
    mimeType: 'application/pdf',
    originalName: 'nadia-nid.pdf',
    buffer: buildSamplePdfBuffer('Holder: Nadia Islam | NID: 1995269306123'),
  });
  const nid4 = await saveFile({
    id: 'sample-vol-tanvir.pdf',
    kind: 'nid',
    mimeType: 'application/pdf',
    originalName: 'tanvir-nid.pdf',
    buffer: buildSamplePdfBuffer('Holder: Tanvir Ahmed | NID: 1998269407234'),
  });
  const nid5 = await saveFile({
    id: 'sample-vol-sadia.pdf',
    kind: 'nid',
    mimeType: 'application/pdf',
    originalName: 'sadia-nid.pdf',
    buffer: buildSamplePdfBuffer('Holder: Sadia Rahman | NID: 1999269508345'),
  });
  const nid6 = await saveFile({
    id: 'sample-vol-mahmudul.pdf',
    kind: 'nid',
    mimeType: 'application/pdf',
    originalName: 'mahmudul-nid.pdf',
    buffer: buildSamplePdfBuffer('Holder: Mahmudul Hasan | NID: 2000269609456'),
  });

  const userSql = `
    INSERT INTO users (
      role, first_name, last_name, organization, email, phone, area, address,
      password_hash, motivation, avatar_path, nid_path, verification_status,
      verified_by, verified_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id
  `;

  const d1 = await insertReturningId(userSql, [
    'donor', 'Rahim', 'Uddin', 'Rahim Catering & Events', 'donor@foodbees.org', '01711000001',
    'Bashundhara R/A', 'Block C, Road 4, Bashundhara R/A, Dhaka', donorHash, '', '', nid1,
    'approved', adminId, nowIso, nowIso,
  ]);
  const d2 = await insertReturningId(userSql, [
    'donor', 'Farzana', 'Kabir', 'Green Leaf Kitchen', 'banani.kitchen@foodbees.org', '01711000002',
    'Banani', 'Road 11, House 42, Banani, Dhaka', donorHash, '', '', nid2,
    'approved', adminId, nowIso, nowIso,
  ]);
  await insertReturningId(userSql, [
    'donor', 'Nadia', 'Islam', 'Dhaka Event Planners', 'pending.donor@foodbees.org', '01711000003',
    'Uttara', 'Sector 7, Road 12, Uttara, Dhaka', donorHash, '', '', nid3,
    'pending', null, null, nowIso,
  ]);

  const v1 = await insertReturningId(userSql, [
    'volunteer', 'Tanvir', 'Ahmed', 'NSU Social Services Club', 'volunteer@foodbees.org', '01811000001',
    'Bashundhara R/A', 'Block D, Bashundhara R/A, Dhaka', volHash,
    'Helping collect surplus event food around Bashundhara and deliver it safely before it spoils.',
    '', nid4, 'approved', adminId, nowIso, nowIso,
  ]);
  const v2 = await insertReturningId(userSql, [
    'volunteer', 'Sadia', 'Rahman', 'Youth Food Rescue', 'sadia.vol@foodbees.org', '01811000002',
    'Banani', 'Block F, Banani, Dhaka', volHash,
    'Focused on reducing restaurant surplus waste and fighting child undernutrition across Dhaka.',
    '', nid5, 'approved', adminId, nowIso, nowIso,
  ]);
  await insertReturningId(userSql, [
    'volunteer', 'Mahmudul', 'Hasan', 'Mirpur Community Volunteers', 'pending.vol@foodbees.org', '01811000003',
    'Mirpur', 'Section 10, Mirpur, Dhaka', volHash,
    'Available evenings and weekends with a motorbike for rapid pickups and deliveries.',
    '', nid6, 'pending', null, null, nowIso,
  ]);

  const donSql = `
    INSERT INTO donations (
      donor_id, title, category, quantity_desc, estimated_servings,
      pickup_address, area, contact_phone, cooked_at, expires_at, hygiene_notes,
      status, volunteer_id, claimed_at, picked_up_at, conservation_notes, conserved_at,
      distribution_location, people_served, distribution_notes, distributed_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id
  `;
  const evSql = `
    INSERT INTO donation_events (donation_id, actor_role, actor_name, status, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `;

  const don1 = await insertReturningId(donSql, [
    d1, 'Fresh Chicken Biryani & Salad Boxes', 'cooked_food', '45 sealed foil containers', 45,
    'Block C, Road 4, Bashundhara R/A (Near Apollo Gate)', 'Bashundhara R/A', '01711000001',
    isoHoursFromNow(-1), isoHoursFromNow(5), 'Freshly cooked for corporate seminar, untouched surplus, packed warm in hygienic boxes.',
    'pending', null, null, null, '', null, '', 0, '', null, isoHoursFromNow(-0.5), isoHoursFromNow(-0.5),
  ]);
  await execute(evSql, [don1, 'donor', 'Rahim Uddin', 'pending', 'Posted 45 sealed boxes of Chicken Biryani ready for pickup.', isoHoursFromNow(-0.5)]);

  const don2 = await insertReturningId(donSql, [
    d2, 'Dry Staples: Rice, Lentils & Dates Packs', 'dry_food', '30 family packs (2 kg each)', 60,
    'Road 11, House 42, Banani, Dhaka', 'Banani', '01711000002',
    null, isoHoursFromNow(48), 'Sealed dry grocery packets stored in cool dry pantry.',
    'pending', null, null, null, '', null, '', 0, '', null, isoHoursFromNow(-2), isoHoursFromNow(-2),
  ]);
  await execute(evSql, [don2, 'donor', 'Farzana Kabir', 'pending', 'Posted 30 dry staple family packs for distribution.', isoHoursFromNow(-2)]);

  const don3 = await insertReturningId(donSql, [
    d1, 'Bhuna Khichuri & Roasted Chicken Portions', 'cooked_food', '25 takeaway boxes', 25,
    'Block C, Road 4, Bashundhara R/A, Dhaka', 'Bashundhara R/A', '01711000001',
    isoHoursFromNow(-2), isoHoursFromNow(4), 'Stored in insulated food warmers; ready for immediate pickup.',
    'claimed', v1, isoHoursFromNow(-0.3), null, '', null, '', 0, '', null, isoHoursFromNow(-1.5), isoHoursFromNow(-0.3),
  ]);
  await execute(evSql, [don3, 'donor', 'Rahim Uddin', 'pending', 'Posted 25 boxes of Bhuna Khichuri.', isoHoursFromNow(-1.5)]);
  await execute(evSql, [don3, 'volunteer', 'Tanvir Ahmed', 'claimed', 'Claimed pickup — heading to Bashundhara Block C.', isoHoursFromNow(-0.3)]);

  const don4 = await insertReturningId(donSql, [
    d2, 'Corporate Lunch Rice, Fish Curry & Vegetable Packs', 'cooked_food', '40 clean lunch packs', 40,
    'Road 11, House 42, Banani, Dhaka', 'Banani', '01711000002',
    isoHoursFromNow(-3), isoHoursFromNow(3), 'Packed cleanly from untouched buffet trays.',
    'conserved', v2, isoHoursFromNow(-2.5), isoHoursFromNow(-2), 'Temperature checked, re-sealed in food-grade boxes, sorted into individual meal portions.', isoHoursFromNow(-1.2),
    '', 0, '', null, isoHoursFromNow(-3), isoHoursFromNow(-1.2),
  ]);
  await execute(evSql, [don4, 'donor', 'Farzana Kabir', 'pending', 'Posted 40 lunch packs.', isoHoursFromNow(-3)]);
  await execute(evSql, [don4, 'volunteer', 'Sadia Rahman', 'claimed', 'Accepted pickup from Banani Road 11.', isoHoursFromNow(-2.5)]);
  await execute(evSql, [don4, 'volunteer', 'Sadia Rahman', 'picked_up', 'Collected all 40 packs in insulated carriers.', isoHoursFromNow(-2)]);
  await execute(evSql, [don4, 'volunteer', 'Sadia Rahman', 'conserved', 'Quality & hygiene verified; packed for Korail area distribution.', isoHoursFromNow(-1.2)]);

  const don5 = await insertReturningId(donSql, [
    d1, 'Wedding Banquet Kacchi & Roast Meal Packs', 'cooked_food', '120 meal boxes', 120,
    'International Convention City Bashundhara, Dhaka', 'Bashundhara R/A', '01711000001',
    isoHoursFromNow(-30), isoHoursFromNow(-24), 'Untouched banquet trays packed cleanly within 1 hour of service.',
    'distributed', v1, isoHoursFromNow(-29.5), isoHoursFromNow(-29), 'Verified freshness and temperature, divided into 120 sealed boxes.', isoHoursFromNow(-28.2),
    'Kuril Flyover & Nikunja Informal Settlement', 120, 'Distributed smoothly to families and day laborers.', isoHoursFromNow(-27), isoHoursFromNow(-30), isoHoursFromNow(-27),
  ]);
  await execute(evSql, [don5, 'volunteer', 'Tanvir Ahmed', 'distributed', 'Delivered 120 warm meal boxes at Kuril Flyover & Nikunja.', isoHoursFromNow(-27)]);

  const don6 = await insertReturningId(donSql, [
    d2, 'Evening Restaurant Surplus Meals & Fruit', 'cooked_food', '85 meal packs', 85,
    'Road 11, Banani, Dhaka', 'Banani', '01711000002',
    isoHoursFromNow(-54), isoHoursFromNow(-48), 'Fresh daily surplus packed before closing.',
    'distributed', v2, isoHoursFromNow(-53.5), isoHoursFromNow(-53), 'Inspected and packed with clean water bottles.', isoHoursFromNow(-52),
    'Korail Community & Banani Railway Gate', 85, 'Served 85 residents including children and elderly.', isoHoursFromNow(-51), isoHoursFromNow(-54), isoHoursFromNow(-51),
  ]);
  await execute(evSql, [don6, 'volunteer', 'Sadia Rahman', 'distributed', 'Served 85 people near Korail & Banani Railway Gate.', isoHoursFromNow(-51)]);

  const don7 = await insertReturningId(donSql, [
    d1, 'Clean Winter Clothes & Dry Biscuits', 'clothes', '45 family bundles', 45,
    'Block C, Bashundhara R/A, Dhaka', 'Bashundhara R/A', '01711000001',
    null, isoHoursFromNow(-72), 'Washed and sorted warm garments with packaged snacks.',
    'distributed', v1, isoHoursFromNow(-76), isoHoursFromNow(-75), 'Sorted by children and adult sizes.', isoHoursFromNow(-74),
    'Nadda & Bashundhara Gate Area', 45, 'Distributed to 45 individuals in need.', isoHoursFromNow(-73), isoHoursFromNow(-77), isoHoursFromNow(-73),
  ]);
  await execute(evSql, [don7, 'volunteer', 'Tanvir Ahmed', 'distributed', 'Completed distribution to 45 people near Nadda.', isoHoursFromNow(-73)]);

  await execute(
    'INSERT INTO contact_messages (name, email, phone, subject, message, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [
      'Kamrul Hasan',
      'kamrul@dhakacaterers.example',
      '01755123456',
      'Weekly Restaurant Partnership',
      'We host weekend events in Gulshan and want to partner with FoodBees volunteers to donate untouched surplus meals every Friday night.',
      nowIso,
    ]
  );
}

async function initDb() {
  if (READ_ONLY_MODE) {
    try {
      const existing = await queryOne('SELECT COUNT(*) AS cnt FROM admins');
      if (Number(existing?.cnt || 0) > 0) {
        dbInitialized = true;
        return;
      }
    } catch {
      // Fresh uninitialized database -> proceed to create schema & seed once
    }
  }
  await initSchema();
  await seedIfEmpty();
  dbInitialized = true;
}

module.exports = {
  isPostgres,
  READ_ONLY_MODE,
  initDb,
  queryAll,
  queryOne,
  execute,
  insertReturningId,
  saveFile,
  getFile,
  deleteFile,
};
