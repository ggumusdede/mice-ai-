// Mirrors the language choice onto the signed-in user's profile (PUT /api/auth/language). Fire-and-forget: the choice is already
// stored locally; anonymous visitors and offline devices simply skip it.
import { api, getToken } from '../api/client';
import type { Lang } from './lang';

export async function syncServerLanguage(l: Lang): Promise<void> {
  if (!getToken()) return;
  try { await api.auth.setLanguage(l); } catch { /* offline / not allowed — localStorage keeps the choice */ }
}
