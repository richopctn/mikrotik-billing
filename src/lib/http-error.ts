export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const httpError = {
  badRequest(message: string, details?: unknown) {
    return new HttpError(400, message, details);
  },
  unauthorized(message = 'Silakan login terlebih dahulu') {
    return new HttpError(401, message);
  },
  forbidden(message = 'Akses ditolak') {
    return new HttpError(403, message);
  },
  notFound(message = 'Data tidak ditemukan') {
    return new HttpError(404, message);
  },
  conflict(message: string) {
    return new HttpError(409, message);
  },
  internal(message = 'Terjadi kesalahan pada server') {
    return new HttpError(500, message);
  },
};
