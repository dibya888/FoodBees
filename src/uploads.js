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

// Memory storage so uploaded files are persisted directly in Postgres / SQLite.
// NID PDFs are further capped at 2 MB intake and losslessly compressed to <= 1 MB stored.
const upload = multer({
  storage: multer.memoryStorage(),
  fileFilter,
  limits: {
    fileSize: 4 * 1024 * 1024, // 4 MB max for photos; NID PDFs enforced at 2 MB intake / 1 MB stored
    files: 2,
  },
});

module.exports = { upload };
