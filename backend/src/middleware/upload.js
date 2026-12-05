import multer from 'multer';
import { badRequest } from '../utils/http.js';
import { runWithContext } from '../utils/context.js';

// Keep uploads in memory: Sharp processes the buffer, only the optimised
// 500x500 result is written to disk.
const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif', 'image/bmp', 'image/tiff'];

const imageMulter = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED.includes(file.mimetype)) return cb(badRequest('Only image files are allowed'));
    cb(null, true);
  },
});

// For database restore uploads (JSON backup files)
const backupMulter = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 200 * 1024 * 1024, files: 1 },
});

/**
 * multer finishes on stream events, outside the request's shop context on a multi-shop server:
 * continue in req.bpContext (set by server/lib/app.mjs) so the rest of the request uses the right shop.
 */
const keepShop = (m) => ({
  single: (field) => {
    const handler = m.single(field);
    return (req, res, next) => handler(req, res, (err) => (req.bpContext ? runWithContext(req.bpContext, () => next(err)) : next(err)));
  },
});
const imageUpload = keepShop(imageMulter);
const backupUpload = keepShop(backupMulter);

export { imageUpload, backupUpload };
