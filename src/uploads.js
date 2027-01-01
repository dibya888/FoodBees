const path = require('path');
const multer = require('multer');

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

function fileFilter(_req, file, cb) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (file.fieldname === 'nid') {
    const okMime = file.mimetype === 'application/pdf' || file.mimetype === 'application/octet-stream';
    if (ext === '.pdf' && okMime) return cb(null, true);
    return cb(new Error('NID document must be a valid PDF file (.pdf).'));
  }

  if (file.fieldname === 'avatar' || file.fieldname === 'photo') {
    const okMime = file.mimetype && file.mimetype.startsWith('image/');
    if (IMAGE_EXTS.has(ext) && okMime) return cb(null, true);
    return cb(new Error('Photo must be a JPG, PNG, or WebP image.'));
  }

  return cb(new Error('Unexpected upload field.'));
}

// Memory storage so uploaded files are persisted directly in Postgres / SQLite
// (survives Render Free Tier ephemeral restarts cleanly)
const upload = multer({
  storage: multer.memoryStorage(),
  fileFilter,
  limits: {
    fileSize: 6 * 1024 * 1024, // 6 MB max per file
    files: 2,
  },
});

module.exports = { upload };
