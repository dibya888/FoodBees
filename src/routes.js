const express = require('express');
const bcrypt = require('bcryptjs');
const {
  isPostgres,
  READ_ONLY_MODE,
  queryAll,
  queryOne,
  execute,
  insertReturningId,
  saveFile,
  getFile,
  deleteFile,
} = require('./db');
const { createSession, destroySession, requireApiRole, requireVerified } = require('./auth');
const { upload } = require('./uploads');
const { compressNidPdf } = require('./pdfCompress');

const router = express.Router();
const CATEGORIES = ['cooked_food', 'dry_food', 'clothes', 'other'];

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function cleanStr(v, max = 500) {
  return String(v ?? '').trim().slice(0, max);
}

function userFullName(u) {
  return `${u.first_name || ''} ${u.last_name || ''}`.trim();
}

async function logEvent(donationId, actorRole, actorName, status, note = '') {
  await execute(
    `INSERT INTO donation_events (donation_id, actor_role, actor_name, status, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [donationId, actorRole, actorName, status, cleanStr(note, 500), new Date().toISOString()]
  );
}

// Global Read-Only Showcase Lock: blocks all DB writes & status changes while allowing login/logout + full read inspection
router.use((req, res, next) => {
  if (!READ_ONLY_MODE) return next();
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (req.path === '/auth/login' || req.path === '/auth/logout') return next();
  return res.status(403).json({
    error: 'Read-only showcase mode is active. Database changes, new entries, and status updates are locked.',
  });
});

// ---------- Public Endpoints ----------

router.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'FoodBees: A Web Application for Distributing the Leftover Food to Underprivileged People of Dhaka City',
    database: isPostgres ? 'postgresql' : 'sqlite',
    read_only: READ_ONLY_MODE,
  });
});

router.get(
  '/stats',
  asyncHandler(async (_req, res) => {
    const peopleServed = Number(
      (await queryOne("SELECT COALESCE(SUM(people_served), 0) AS total FROM donations WHERE status = 'distributed'"))
        ?.total || 0
    );
    const completedRescues = Number(
      (await queryOne("SELECT COUNT(*) AS cnt FROM donations WHERE status = 'distributed'"))?.cnt || 0
    );
    const openPickups = Number(
      (await queryOne("SELECT COUNT(*) AS cnt FROM donations WHERE status = 'pending'"))?.cnt || 0
    );
    const inProgress = Number(
      (await queryOne("SELECT COUNT(*) AS cnt FROM donations WHERE status IN ('claimed', 'picked_up', 'conserved')"))
        ?.cnt || 0
    );
    const verifiedDonors = Number(
      (await queryOne("SELECT COUNT(*) AS cnt FROM users WHERE role = 'donor' AND verification_status = 'approved'"))
        ?.cnt || 0
    );
    const verifiedVolunteers = Number(
      (await queryOne("SELECT COUNT(*) AS cnt FROM users WHERE role = 'volunteer' AND verification_status = 'approved'"))
        ?.cnt || 0
    );

    const recentRescues = await queryAll(`
      SELECT d.id, d.title, d.category, d.area, d.quantity_desc, d.estimated_servings,
             d.status, d.distribution_location, d.people_served, d.distributed_at, d.created_at,
             COALESCE(NULLIF(u.organization, ''), u.first_name) AS donor_label
      FROM donations d
      JOIN users u ON u.id = d.donor_id
      WHERE d.status IN ('pending', 'distributed')
      ORDER BY CASE WHEN d.status = 'pending' THEN 0 ELSE 1 END,
               COALESCE(d.distributed_at, d.created_at) DESC
      LIMIT 6
    `);

    res.json({
      stats: {
        people_served: peopleServed,
        completed_rescues: completedRescues,
        open_pickups: openPickups,
        in_progress: inProgress,
        verified_donors: verifiedDonors,
        verified_volunteers: verifiedVolunteers,
      },
      recent_rescues: recentRescues,
    });
  })
);

router.post(
  '/contact',
  asyncHandler(async (req, res) => {
    const name = cleanStr(req.body.name, 120);
    const email = cleanStr(req.body.email, 160);
    const phone = cleanStr(req.body.phone, 30);
    const subject = cleanStr(req.body.subject, 160) || 'General Inquiry';
    const message = cleanStr(req.body.message, 2000);

    if (!name || !email || !message) {
      return res.status(400).json({ error: 'Name, email, and message are required.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }

    await execute(
      `INSERT INTO contact_messages (name, email, phone, subject, message, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [name, email, phone, subject, message, new Date().toISOString()]
    );

    res.status(201).json({ ok: true, message: 'Thank you! Your message has been sent to the FoodBees team.' });
  })
);

// ---------- Authentication Endpoints ----------

router.get('/auth/me', (req, res) => {
  if (!req.auth) {
    return res.json({ authenticated: false, user: null, role: null, read_only: READ_ONLY_MODE });
  }
  res.json({ authenticated: true, role: req.auth.role, user: req.auth.user, read_only: READ_ONLY_MODE });
});

router.post(
  '/auth/register',
  upload.fields([
    { name: 'nid', maxCount: 1 },
    { name: 'avatar', maxCount: 1 },
  ]),
  asyncHandler(async (req, res) => {
    const nidFile = req.files?.nid?.[0];
    const avatarFile = req.files?.avatar?.[0];

    const role = cleanStr(req.body.role, 20).toLowerCase();
    const firstName = cleanStr(req.body.first_name, 80);
    const lastName = cleanStr(req.body.last_name, 80);
    const organization = cleanStr(req.body.organization, 120);
    const email = cleanStr(req.body.email, 160).toLowerCase();
    const phone = cleanStr(req.body.phone, 20).replace(/\s+/g, '');
    const area = cleanStr(req.body.area, 80) || 'Bashundhara R/A';
    const address = cleanStr(req.body.address, 250);
    const password = String(req.body.password || '');
    const motivation = cleanStr(req.body.motivation, 1000);

    if (!['donor', 'volunteer'].includes(role)) {
      return res.status(400).json({ error: 'Please select Donor or Volunteer role.' });
    }
    if (!firstName || !email || !phone || !password) {
      return res.status(400).json({ error: 'Name, email, phone, and password are required.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (!/^\+?\d{10,15}$/.test(phone)) {
      return res.status(400).json({ error: 'Please enter a valid phone number (e.g. 017XXXXXXXX).' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (role === 'volunteer' && !motivation) {
      return res.status(400).json({ error: 'Please share briefly why you want to volunteer.' });
    }
    if (!nidFile) {
      return res.status(400).json({ error: 'Please upload your National Identity Card (NID) as a PDF.' });
    }

    const existing = await queryOne('SELECT id FROM users WHERE email = ? OR phone = ?', [email, phone]);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email or phone number already exists.' });
    }

    let compressedNid;
    try {
      compressedNid = await compressNidPdf(nidFile.buffer);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const nidKey = await saveFile({
      kind: 'nid',
      mimeType: 'application/pdf',
      originalName: nidFile.originalname,
      buffer: compressedNid.buffer,
    });

    let avatarKey = '';
    if (avatarFile) {
      avatarKey = await saveFile({
        kind: 'photo',
        mimeType: avatarFile.mimetype || 'image/jpeg',
        originalName: avatarFile.originalname,
        buffer: avatarFile.buffer,
      });
    }

    const passwordHash = bcrypt.hashSync(password, 10);
    const nowIso = new Date().toISOString();

    const userId = await insertReturningId(
      `INSERT INTO users (
        role, first_name, last_name, organization, email, phone, area, address,
        password_hash, motivation, avatar_path, nid_path, verification_status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?) RETURNING id`,
      [
        role, firstName, lastName, organization, email, phone, area, address,
        passwordHash, motivation, avatarKey, nidKey, nowIso,
      ]
    );

    await createSession(res, role, userId);

    res.status(201).json({
      ok: true,
      role,
      redirect: role === 'donor' ? '/donor' : '/volunteer',
      message: 'Registration complete! Your NID has been submitted for Admin verification.',
    });
  })
);

router.post(
  '/auth/login',
  asyncHandler(async (req, res) => {
    const role = cleanStr(req.body.role, 20).toLowerCase();
    const identifier = cleanStr(req.body.identifier, 160);
    const password = String(req.body.password || '');

    if (!identifier || !password) {
      return res.status(400).json({ error: 'Please enter your credentials.' });
    }

    if (role === 'admin') {
      const admin = await queryOne('SELECT * FROM admins WHERE username = ?', [identifier]);
      if (!admin || !bcrypt.compareSync(password, admin.password_hash)) {
        return res.status(401).json({ error: 'Invalid admin username or password.' });
      }
      await createSession(res, 'admin', Number(admin.id));
      return res.json({ ok: true, role: 'admin', redirect: '/admin' });
    }

    const normalizedEmail = identifier.toLowerCase();
    const normalizedPhone = identifier.replace(/\s+/g, '');

    let user;
    if (role === 'donor' || role === 'volunteer') {
      user = await queryOne(
        'SELECT * FROM users WHERE role = ? AND (email = ? OR phone = ?)',
        [role, normalizedEmail, normalizedPhone]
      );
    } else {
      user = await queryOne(
        'SELECT * FROM users WHERE email = ? OR phone = ?',
        [normalizedEmail, normalizedPhone]
      );
    }

    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid email/phone or password.' });
    }

    await createSession(res, user.role, Number(user.id));
    res.json({
      ok: true,
      role: user.role,
      redirect: user.role === 'donor' ? '/donor' : '/volunteer',
    });
  })
);

router.post(
  '/auth/logout',
  asyncHandler(async (req, res) => {
    await destroySession(req, res);
    res.json({ ok: true });
  })
);

router.post(
  '/auth/change-password',
  requireApiRole(['donor', 'volunteer']),
  asyncHandler(async (req, res) => {
    const currentPassword = String(req.body.current_password || '');
    const newPassword = String(req.body.new_password || '');
    if (!currentPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'Current password and a new password (min 6 characters) are required.' });
    }
    const user = await queryOne('SELECT id, password_hash FROM users WHERE id = ?', [req.auth.id]);
    if (!user || !bcrypt.compareSync(currentPassword, user.password_hash)) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }
    await execute('UPDATE users SET password_hash = ? WHERE id = ?', [
      bcrypt.hashSync(newPassword, 10),
      req.auth.id,
    ]);
    res.json({ ok: true, message: 'Password updated successfully.' });
  })
);

router.post(
  '/auth/reupload-nid',
  requireApiRole(['donor', 'volunteer']),
  upload.single('nid'),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'Please upload a valid NID PDF file.' });
    }
    let compressedNid;
    try {
      compressedNid = await compressNidPdf(req.file.buffer);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const oldNid = req.auth.user.nid_path;
    const newNidKey = await saveFile({
      kind: 'nid',
      mimeType: 'application/pdf',
      originalName: req.file.originalname,
      buffer: compressedNid.buffer,
    });

    await execute(
      `UPDATE users
       SET nid_path = ?, verification_status = 'pending', rejection_reason = '',
           verified_by = NULL, verified_at = NULL
       WHERE id = ?`,
      [newNidKey, req.auth.id]
    );

    await deleteFile(oldNid);
    res.json({ ok: true, message: 'NID PDF re-uploaded and submitted for Admin review.' });
  })
);

// ---------- Donor Endpoints ----------

router.get(
  '/donor/donations',
  requireApiRole('donor'),
  asyncHandler(async (req, res) => {
    const donations = await queryAll(
      `SELECT d.*,
              v.first_name AS volunteer_first_name,
              v.last_name AS volunteer_last_name,
              v.phone AS volunteer_phone,
              v.area AS volunteer_area
       FROM donations d
       LEFT JOIN users v ON v.id = d.volunteer_id
       WHERE d.donor_id = ?
       ORDER BY d.created_at DESC`,
      [req.auth.id]
    );

    const summary = {
      total: donations.length,
      active: donations.filter((d) => ['pending', 'claimed', 'picked_up', 'conserved'].includes(d.status)).length,
      completed: donations.filter((d) => d.status === 'distributed').length,
      people_served: donations.reduce(
        (acc, d) => acc + (d.status === 'distributed' ? Number(d.people_served || 0) : 0),
        0
      ),
    };

    res.json({ user: req.auth.user, summary, donations });
  })
);

router.post(
  '/donor/donations',
  requireApiRole('donor'),
  requireVerified,
  upload.single('photo'),
  asyncHandler(async (req, res) => {
    const title = cleanStr(req.body.title, 160);
    const category = cleanStr(req.body.category, 30);
    const quantityDesc = cleanStr(req.body.quantity_desc, 120);
    const estimatedServings = Math.max(1, Math.min(5000, parseInt(req.body.estimated_servings, 10) || 10));
    const pickupAddress = cleanStr(req.body.pickup_address, 260);
    const area = cleanStr(req.body.area, 80) || req.auth.user.area;
    const contactPhone = cleanStr(req.body.contact_phone, 20) || req.auth.user.phone;
    const cookedAt = cleanStr(req.body.cooked_at, 40) || null;
    const expiresHours = Math.max(1, Math.min(168, parseInt(req.body.expires_hours, 10) || 6));
    const expiresAt = req.body.expires_at
      ? new Date(req.body.expires_at).toISOString()
      : new Date(Date.now() + expiresHours * 3600 * 1000).toISOString();
    const hygieneNotes = cleanStr(req.body.hygiene_notes, 600);

    if (!title || !CATEGORIES.includes(category) || !quantityDesc || !pickupAddress) {
      return res.status(400).json({ error: 'Please fill in title, category, quantity, and pickup address.' });
    }

    let photoKey = '';
    if (req.file) {
      photoKey = await saveFile({
        kind: 'photo',
        mimeType: req.file.mimetype || 'image/jpeg',
        originalName: req.file.originalname,
        buffer: req.file.buffer,
      });
    }

    const nowIso = new Date().toISOString();
    const donationId = await insertReturningId(
      `INSERT INTO donations (
        donor_id, title, category, quantity_desc, estimated_servings,
        pickup_address, area, contact_phone, cooked_at, expires_at,
        hygiene_notes, photo_path, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?) RETURNING id`,
      [
        req.auth.id, title, category, quantityDesc, estimatedServings,
        pickupAddress, area, contactPhone, cookedAt, expiresAt,
        hygieneNotes, photoKey, nowIso, nowIso,
      ]
    );

    await logEvent(
      donationId,
      'donor',
      userFullName(req.auth.user),
      'pending',
      `Posted "${title}" (${quantityDesc}, est. ${estimatedServings} servings) in ${area}.`
    );

    res.status(201).json({
      ok: true,
      id: donationId,
      message: 'Donation posted! Volunteers in your area can now claim it.',
    });
  })
);

router.post(
  '/donor/donations/:id/cancel',
  requireApiRole('donor'),
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const donation = await queryOne('SELECT * FROM donations WHERE id = ? AND donor_id = ?', [id, req.auth.id]);
    if (!donation) return res.status(404).json({ error: 'Donation not found.' });
    if (donation.status !== 'pending') {
      return res.status(400).json({ error: 'Only unclaimed (pending) donations can be cancelled by the donor.' });
    }

    await execute("UPDATE donations SET status = 'cancelled', updated_at = ? WHERE id = ?", [
      new Date().toISOString(),
      id,
    ]);
    await logEvent(id, 'donor', userFullName(req.auth.user), 'cancelled', 'Donation cancelled by donor.');
    res.json({ ok: true });
  })
);

// ---------- Volunteer Endpoints ----------

router.get(
  '/volunteer/overview',
  requireApiRole('volunteer'),
  asyncHandler(async (req, res) => {
    const areaFilter = cleanStr(req.query.area, 80);
    const catFilter = cleanStr(req.query.category, 30);

    let availSql = `
      SELECT d.*,
             u.first_name AS donor_first_name,
             u.last_name AS donor_last_name,
             u.organization AS donor_organization
      FROM donations d
      JOIN users u ON u.id = d.donor_id
      WHERE d.status = 'pending'
    `;
    const params = [];
    if (areaFilter && areaFilter !== 'all') {
      availSql += ' AND d.area = ?';
      params.push(areaFilter);
    }
    if (catFilter && catFilter !== 'all') {
      availSql += ' AND d.category = ?';
      params.push(catFilter);
    }
    availSql += ' ORDER BY d.expires_at ASC';

    const available = await queryAll(availSql, params);

    const myMissions = await queryAll(
      `SELECT d.*,
              u.first_name AS donor_first_name,
              u.last_name AS donor_last_name,
              u.organization AS donor_organization
       FROM donations d
       JOIN users u ON u.id = d.donor_id
       WHERE d.volunteer_id = ?
       ORDER BY CASE WHEN d.status IN ('claimed', 'picked_up', 'conserved') THEN 0 ELSE 1 END,
                d.updated_at DESC`,
      [req.auth.id]
    );

    const activeMissions = myMissions.filter((m) => ['claimed', 'picked_up', 'conserved'].includes(m.status));
    const completedMissions = myMissions.filter((m) => m.status === 'distributed');

    res.json({
      user: req.auth.user,
      summary: {
        available_count: available.length,
        active_count: activeMissions.length,
        completed_count: completedMissions.length,
        people_served: completedMissions.reduce((acc, m) => acc + Number(m.people_served || 0), 0),
      },
      available,
      active_missions: activeMissions,
      completed_missions: completedMissions,
    });
  })
);

router.post(
  '/volunteer/donations/:id/claim',
  requireApiRole('volunteer'),
  requireVerified,
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const nowIso = new Date().toISOString();

    const result = await execute(
      `UPDATE donations
       SET status = 'claimed', volunteer_id = ?, claimed_at = ?, updated_at = ?
       WHERE id = ? AND status = 'pending'`,
      [req.auth.id, nowIso, nowIso, id]
    );

    if (result.changes === 0) {
      return res.status(409).json({ error: 'This donation is no longer available (already claimed or cancelled).' });
    }

    await logEvent(
      id,
      'volunteer',
      userFullName(req.auth.user),
      'claimed',
      cleanStr(req.body.note, 300) || 'Pickup mission accepted by volunteer.'
    );

    res.json({ ok: true, message: 'Mission claimed! Please coordinate pickup with the donor.' });
  })
);

router.post(
  '/volunteer/donations/:id/release',
  requireApiRole('volunteer'),
  requireVerified,
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const reason = cleanStr(req.body.reason, 300) || 'Released back to open queue by volunteer.';
    const nowIso = new Date().toISOString();

    const result = await execute(
      `UPDATE donations
       SET status = 'pending', volunteer_id = NULL, claimed_at = NULL, updated_at = ?
       WHERE id = ? AND volunteer_id = ? AND status = 'claimed'`,
      [nowIso, id, req.auth.id]
    );

    if (result.changes === 0) {
      return res.status(400).json({ error: 'Only your claimed (not yet picked up) missions can be released.' });
    }

    await logEvent(id, 'volunteer', userFullName(req.auth.user), 'pending', reason);
    res.json({ ok: true, message: 'Mission released back to the available pickup board.' });
  })
);

router.post(
  '/volunteer/donations/:id/status',
  requireApiRole('volunteer'),
  requireVerified,
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const nextStatus = cleanStr(req.body.status, 30);
    const nowIso = new Date().toISOString();

    const donation = await queryOne(
      'SELECT * FROM donations WHERE id = ? AND volunteer_id = ?',
      [id, req.auth.id]
    );
    if (!donation) return res.status(404).json({ error: 'Assigned mission not found.' });

    const allowedTransitions = {
      claimed: 'picked_up',
      picked_up: 'conserved',
      conserved: 'distributed',
    };
    if (allowedTransitions[donation.status] !== nextStatus) {
      return res.status(400).json({
        error: `Invalid status transition from "${donation.status}" to "${nextStatus}".`,
      });
    }

    const volName = userFullName(req.auth.user);

    if (nextStatus === 'picked_up') {
      const note = cleanStr(req.body.note, 400) || 'Items collected from donor pickup location.';
      await execute(
        "UPDATE donations SET status = 'picked_up', picked_up_at = ?, updated_at = ? WHERE id = ?",
        [nowIso, nowIso, id]
      );
      await logEvent(id, 'volunteer', volName, 'picked_up', note);
      return res.json({ ok: true, message: 'Marked as Picked Up! Next: complete conservation & safety check.' });
    }

    if (nextStatus === 'conserved') {
      const conservationNotes = cleanStr(req.body.conservation_notes, 600);
      if (!conservationNotes) {
        return res.status(400).json({ error: 'Please record food safety / conservation & packaging notes.' });
      }
      await execute(
        `UPDATE donations
         SET status = 'conserved', conservation_notes = ?, conserved_at = ?, updated_at = ?
         WHERE id = ?`,
        [conservationNotes, nowIso, nowIso, id]
      );
      await logEvent(id, 'volunteer', volName, 'conserved', conservationNotes);
      return res.json({ ok: true, message: 'Conservation & quality check logged! Ready for distribution.' });
    }

    if (nextStatus === 'distributed') {
      const distributionLocation = cleanStr(req.body.distribution_location, 250);
      const peopleServed = parseInt(req.body.people_served, 10);
      const distributionNotes = cleanStr(req.body.distribution_notes, 600);

      if (!distributionLocation || !Number.isFinite(peopleServed) || peopleServed <= 0) {
        return res.status(400).json({
          error: 'Please enter distribution location and number of people served (at least 1).',
        });
      }

      await execute(
        `UPDATE donations
         SET status = 'distributed',
             distribution_location = ?,
             people_served = ?,
             distribution_notes = ?,
             distributed_at = ?,
             updated_at = ?
         WHERE id = ?`,
        [distributionLocation, peopleServed, distributionNotes, nowIso, nowIso, id]
      );

      await logEvent(
        id,
        'volunteer',
        volName,
        'distributed',
        `Distributed to ${peopleServed} people at ${distributionLocation}.${distributionNotes ? ' ' + distributionNotes : ''}`
      );
      return res.json({ ok: true, message: `Logged distribution to ${peopleServed} people.` });
    }

    return res.status(400).json({ error: 'Unsupported status.' });
  })
);

// ---------- Shared Donation Timeline ----------

router.get(
  '/donations/:id/events',
  requireApiRole(['admin', 'donor', 'volunteer']),
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const donation = await queryOne('SELECT * FROM donations WHERE id = ?', [id]);
    if (!donation) return res.status(404).json({ error: 'Donation not found.' });

    if (req.auth.role === 'donor' && Number(donation.donor_id) !== req.auth.id) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    if (
      req.auth.role === 'volunteer' &&
      Number(donation.volunteer_id) !== req.auth.id &&
      donation.status !== 'pending'
    ) {
      return res.status(403).json({ error: 'Access denied.' });
    }

    const events = await queryAll(
      'SELECT * FROM donation_events WHERE donation_id = ? ORDER BY id ASC',
      [id]
    );
    res.json({ donation, events });
  })
);

// ---------- Admin Endpoints ----------

router.get(
  '/admin/overview',
  requireApiRole('admin'),
  asyncHandler(async (req, res) => {
    const users = await queryAll(`
      SELECT id, role, first_name, last_name, organization, email, phone, area, address,
             motivation, avatar_path, nid_path, verification_status, rejection_reason,
             verified_at, created_at
      FROM users
      ORDER BY CASE verification_status WHEN 'pending' THEN 0 WHEN 'rejected' THEN 1 ELSE 2 END,
               created_at DESC
    `);

    const donations = await queryAll(`
      SELECT d.*,
             du.first_name AS donor_first_name,
             du.last_name AS donor_last_name,
             du.organization AS donor_organization,
             du.phone AS donor_phone,
             vu.first_name AS volunteer_first_name,
             vu.last_name AS volunteer_last_name,
             vu.phone AS volunteer_phone
      FROM donations d
      JOIN users du ON du.id = d.donor_id
      LEFT JOIN users vu ON vu.id = d.volunteer_id
      ORDER BY d.created_at DESC
    `);

    const messages = await queryAll('SELECT * FROM contact_messages ORDER BY created_at DESC');

    const approvedVolunteers = users
      .filter((u) => u.role === 'volunteer' && u.verification_status === 'approved')
      .map((v) => ({ id: Number(v.id), name: userFullName(v), area: v.area, phone: v.phone }));

    const kpis = {
      pending_verifications: users.filter((u) => u.verification_status === 'pending').length,
      verified_donors: users.filter((u) => u.role === 'donor' && u.verification_status === 'approved').length,
      verified_volunteers: users.filter((u) => u.role === 'volunteer' && u.verification_status === 'approved').length,
      active_donations: donations.filter((d) => ['pending', 'claimed', 'picked_up', 'conserved'].includes(d.status)).length,
      completed_donations: donations.filter((d) => d.status === 'distributed').length,
      people_served: donations.reduce(
        (acc, d) => acc + (d.status === 'distributed' ? Number(d.people_served || 0) : 0),
        0
      ),
      unread_messages: messages.filter((m) => m.status === 'new').length,
    };

    res.json({
      admin: req.auth.user,
      kpis,
      users,
      donations,
      messages,
      approved_volunteers: approvedVolunteers,
    });
  })
);

router.post(
  '/admin/users/:id/verify',
  requireApiRole('admin'),
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const decision = cleanStr(req.body.decision, 20).toLowerCase();
    const reason = cleanStr(req.body.reason, 400);

    if (!['approved', 'rejected', 'pending'].includes(decision)) {
      return res.status(400).json({ error: 'Decision must be approved, rejected, or pending.' });
    }
    if (decision === 'rejected' && !reason) {
      return res.status(400).json({ error: 'Please provide a rejection reason so the user knows what to fix.' });
    }

    const user = await queryOne('SELECT id FROM users WHERE id = ?', [id]);
    if (!user) return res.status(404).json({ error: 'User not found.' });

    await execute(
      `UPDATE users
       SET verification_status = ?,
           rejection_reason = ?,
           verified_by = ?,
           verified_at = ?
       WHERE id = ?`,
      [
        decision,
        decision === 'rejected' ? reason : '',
        decision === 'pending' ? null : req.auth.id,
        decision === 'pending' ? null : new Date().toISOString(),
        id,
      ]
    );

    res.json({ ok: true, message: `Account marked as ${decision}.` });
  })
);

router.get(
  '/admin/users/:id/nid',
  requireApiRole('admin'),
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const user = await queryOne('SELECT nid_path FROM users WHERE id = ?', [id]);
    if (!user || !user.nid_path) {
      return res.status(404).send('NID document not found.');
    }

    const file = await getFile(user.nid_path, 'nid');
    if (!file) {
      return res.status(404).send('NID PDF missing in storage.');
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="nid-user-${id}.pdf"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(file.data);
  })
);

router.delete(
  '/admin/users/:id',
  requireApiRole('admin'),
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const user = await queryOne('SELECT id, avatar_path, nid_path FROM users WHERE id = ?', [id]);
    if (!user) return res.status(404).json({ error: 'User not found.' });

    await execute("DELETE FROM sessions WHERE user_id = ? AND role IN ('donor', 'volunteer')", [id]);
    await execute('DELETE FROM users WHERE id = ?', [id]);
    await deleteFile(user.avatar_path);
    await deleteFile(user.nid_path);

    res.json({ ok: true });
  })
);

router.post(
  '/admin/donations/:id/assign',
  requireApiRole('admin'),
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const volunteerId = parseInt(req.body.volunteer_id, 10);

    const volunteer = await queryOne(
      "SELECT * FROM users WHERE id = ? AND role = 'volunteer' AND verification_status = 'approved'",
      [volunteerId]
    );
    if (!volunteer) return res.status(400).json({ error: 'Please select a verified volunteer.' });

    const nowIso = new Date().toISOString();
    const result = await execute(
      `UPDATE donations
       SET status = 'claimed', volunteer_id = ?, claimed_at = ?, updated_at = ?
       WHERE id = ? AND status = 'pending'`,
      [volunteerId, nowIso, nowIso, id]
    );

    if (result.changes === 0) {
      return res.status(400).json({ error: 'Only pending donations can be manually assigned.' });
    }

    await logEvent(
      id,
      'admin',
      req.auth.user.full_name || req.auth.user.username,
      'claimed',
      `Admin assigned pickup to verified volunteer ${userFullName(volunteer)}.`
    );
    res.json({ ok: true, message: `Assigned to ${userFullName(volunteer)}.` });
  })
);

router.post(
  '/admin/donations/:id/cancel',
  requireApiRole('admin'),
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const note = cleanStr(req.body.note, 300) || 'Cancelled by Admin.';
    const donation = await queryOne('SELECT id, status FROM donations WHERE id = ?', [id]);
    if (!donation) return res.status(404).json({ error: 'Donation not found.' });
    if (donation.status === 'distributed') {
      return res.status(400).json({ error: 'Cannot cancel an already distributed donation.' });
    }

    await execute("UPDATE donations SET status = 'cancelled', updated_at = ? WHERE id = ?", [
      new Date().toISOString(),
      id,
    ]);
    await logEvent(id, 'admin', req.auth.user.full_name || req.auth.user.username, 'cancelled', note);
    res.json({ ok: true });
  })
);

router.delete(
  '/admin/donations/:id',
  requireApiRole('admin'),
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const donation = await queryOne('SELECT photo_path FROM donations WHERE id = ?', [id]);
    if (!donation) return res.status(404).json({ error: 'Donation not found.' });

    await execute('DELETE FROM donations WHERE id = ?', [id]);
    await deleteFile(donation.photo_path);
    res.json({ ok: true });
  })
);

router.post(
  '/admin/messages/:id/status',
  requireApiRole('admin'),
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const status = cleanStr(req.body.status, 20);
    if (!['new', 'read', 'resolved'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status.' });
    }
    await execute('UPDATE contact_messages SET status = ? WHERE id = ?', [status, id]);
    res.json({ ok: true });
  })
);

router.delete(
  '/admin/messages/:id',
  requireApiRole('admin'),
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    await execute('DELETE FROM contact_messages WHERE id = ?', [id]);
    res.json({ ok: true });
  })
);

router.post(
  '/admin/credentials',
  requireApiRole('admin'),
  asyncHandler(async (req, res) => {
    const currentPassword = String(req.body.current_password || '');
    const newUsername = cleanStr(req.body.username, 80);
    const newPassword = String(req.body.new_password || '');

    const admin = await queryOne('SELECT * FROM admins WHERE id = ?', [req.auth.id]);
    if (!admin || !bcrypt.compareSync(currentPassword, admin.password_hash)) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }
    if (!newUsername) return res.status(400).json({ error: 'Username cannot be empty.' });
    if (newPassword && newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }

    const nextHash = newPassword ? bcrypt.hashSync(newPassword, 10) : admin.password_hash;
    try {
      await execute('UPDATE admins SET username = ?, password_hash = ? WHERE id = ?', [
        newUsername,
        nextHash,
        req.auth.id,
      ]);
    } catch {
      return res.status(409).json({ error: 'Username already taken.' });
    }

    res.json({ ok: true, message: 'Admin credentials updated successfully.' });
  })
);

module.exports = router;
