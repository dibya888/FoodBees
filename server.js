const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { initDb, isPostgres, READ_ONLY_MODE, getFile } = require('./src/db');
const { attachAuth, requirePageRole } = require('./src/auth');
const apiRoutes = require('./src/routes');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const IMAGE_DIR = path.join(__dirname, 'image');

app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  })
);

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(attachAuth);

// Static brand images & frontend assets
app.use('/image', express.static(IMAGE_DIR));
app.use('/assets', express.static(path.join(PUBLIC_DIR, 'assets')));
app.get('/favicon.ico', (_req, res) => res.sendFile(path.join(IMAGE_DIR, 'favicon.png')));

// Uploaded public photos served from PostgreSQL / SQLite (NID PDFs remain strictly private)
app.get('/uploads/photos/:id', async (req, res, next) => {
  try {
    const file = await getFile(req.params.id, 'photo');
    if (!file) return res.status(404).send('Photo not found.');
    res.setHeader('Content-Type', file.mime_type || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(file.data);
  } catch (err) {
    return next(err);
  }
});

// API
app.use('/api', apiRoutes);

// Public web pages
app.get('/', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
app.get('/goals', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'goals.html')));
app.get('/how-it-works', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'how-it-works.html')));
app.get('/team', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'team.html')));
app.get('/register', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'register.html')));
app.get('/login', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'login.html')));

// Role-protected portals
app.get('/donor', requirePageRole('donor'), (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'donor.html'));
});
app.get('/volunteer', requirePageRole('volunteer'), (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'volunteer.html'));
});
app.get('/admin', requirePageRole('admin'), (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

// Error handler (including Multer upload validation errors)
app.use((err, req, res, _next) => {
  console.error('Request error:', err.message);
  if (req.path.startsWith('/api/')) {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return res.status(status).json({ error: err.message || 'Request error.' });
  }
  return res.status(500).send('Something went wrong.');
});

app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API endpoint not found.' });
  }
  return res.status(404).sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(
        `FoodBees running on http://localhost:${PORT} (DB: ${isPostgres ? 'PostgreSQL / Neon' : 'Local SQLite'} | Read-Only: ${READ_ONLY_MODE ? 'LOCKED' : 'OPEN'})`
      );
    });
  })
  .catch((err) => {
    console.error('Failed to initialize database:', err);
    process.exit(1);
  });
