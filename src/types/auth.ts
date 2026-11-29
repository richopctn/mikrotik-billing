export interface AuthUser {
  id: number;
  username: string;
  role: string;
  /** Tanda sesi dari updatedAt admin; berubah saat password/role/akun diubah. */
  sessionVersion?: string;
}
