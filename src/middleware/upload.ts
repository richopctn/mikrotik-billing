import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { env } from '../config/env';
import { httpError } from '../lib/http-error';

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const dir = path.resolve(env.UPLOAD_DIR);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    // Ekstensi berasal dari MIME yang diizinkan, bukan dari nama file klien.
    const ext = MIME_EXTENSIONS[file.mimetype.toLowerCase()];
    cb(null, `${Date.now()}-${crypto.randomUUID()}${ext}`);
  },
});

export const uploadProof = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (MIME_EXTENSIONS[file.mimetype.toLowerCase()]) {
      cb(null, true);
    } else {
      cb(httpError.badRequest('Format bukti bayar harus JPG, PNG, WebP, atau PDF'));
    }
  },
});

/** Cek tanda tangan file agar MIME palsu tidak disimpan sebagai bukti bayar. */
export function validateProofFile(file?: Express.Multer.File): void {
  if (!file) return;
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(file.path).subarray(0, 12);
  } catch {
    fs.rmSync(file.path, { force: true });
    throw httpError.badRequest('File bukti bayar tidak bisa dibaca');
  }

  const valid =
    (file.mimetype === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
    (file.mimetype === 'image/png' && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ||
    (file.mimetype === 'image/webp' && bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') ||
    (file.mimetype === 'application/pdf' && bytes.subarray(0, 4).toString() === '%PDF');

  if (!valid) {
    fs.rmSync(file.path, { force: true });
    throw httpError.badRequest('Isi file tidak sesuai format bukti bayar yang diizinkan');
  }
}

export function proofUrl(file?: Express.Multer.File): string | null {
  return file ? `/uploads/${file.filename}` : null;
}
