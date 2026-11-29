import { httpError } from './http-error';

/** ID dari URL harus bilangan bulat positif; bukan NaN, 0, atau negatif. */
export function positiveId(value: unknown): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw httpError.badRequest('ID tidak valid');
  }
  return id;
}
