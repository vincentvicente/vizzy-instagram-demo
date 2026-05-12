import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';
import { SESSION_SECRET } from '$env/static/private';

/**
 * Encrypted-cookie session for Instagram tokens.
 *
 * Why a cookie and not a server-side Map: this demo deploys to Vercel, where
 * each function invocation can land on a different (stateless) instance. A
 * process-memory Map would lose every session on cold start and disagree
 * across concurrent instances. Putting the encrypted payload directly in an
 * HttpOnly cookie keeps the demo zero-infra while staying secure as long as
 * SESSION_SECRET is kept secret.
 *
 * Crypto: AES-256-GCM. 32-byte key derived from SESSION_SECRET via HKDF-SHA256.
 * 12-byte random IV per encrypt. Auth tag (16 B) appended.
 * On-the-wire format: base64url(iv || ciphertext || tag).
 *
 * Cookie size: long-lived IG token ~~200 chars + JSON wrapping ~~ 300 plaintext,
 * encrypted base64url ~~ 420 chars. Well under the 4 KB cookie limit.
 */
export type InstagramSession = {
	user_id: string;
	access_token: string;
	/** ms epoch when the long-lived access_token expires (60 days from issue). */
	expires_at: number;
	/** ms epoch when the short-lived token was originally issued — used to compute refresh eligibility (>24h old). */
	issued_at: number;
	/** Comma-separated scopes IG returned with the token. */
	scope: string;
};

const SESSION_COOKIE = 'ig_sess';
const STATE_COOKIE = 'ig_oauth_state';
const STATE_TTL_SECONDS = 600; // 10 min — covers the user clicking through IG consent
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 60; // 60 d, matches long-lived token max

// Derive the AES key once at module load. SESSION_SECRET is expected to be a
// 32+ char random string (base64url or hex). HKDF stretches/normalizes it to
// exactly 32 bytes regardless of input length.
const KEY = Buffer.from(
	hkdfSync('sha256', Buffer.from(SESSION_SECRET, 'utf8'), Buffer.alloc(0), 'ig-sess-v1', 32)
);

// ─── encrypt / decrypt ────────────────────────────────────────────────

function encrypt(plaintext: string): string {
	const iv = randomBytes(12);
	const cipher = createCipheriv('aes-256-gcm', KEY, iv);
	const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
	const tag = cipher.getAuthTag();
	return Buffer.concat([iv, ct, tag]).toString('base64url');
}

function decrypt(token: string): string | null {
	try {
		const buf = Buffer.from(token, 'base64url');
		if (buf.length < 12 + 16) return null;
		const iv = buf.subarray(0, 12);
		const tag = buf.subarray(buf.length - 16);
		const ct = buf.subarray(12, buf.length - 16);
		const decipher = createDecipheriv('aes-256-gcm', KEY, iv);
		decipher.setAuthTag(tag);
		return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
	} catch {
		// Any tamper / wrong key / corrupted payload — treat as no session.
		return null;
	}
}

// ─── session API ──────────────────────────────────────────────────────

export function writeSession(cookies: Cookies, session: InstagramSession): void {
	const payload = encrypt(JSON.stringify(session));
	cookies.set(SESSION_COOKIE, payload, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: true,
		maxAge: SESSION_TTL_SECONDS
	});
}

export function readSession(cookies: Cookies): InstagramSession | null {
	const raw = cookies.get(SESSION_COOKIE);
	if (!raw) return null;
	const json = decrypt(raw);
	if (!json) return null;
	try {
		return JSON.parse(json) as InstagramSession;
	} catch {
		return null;
	}
}

export function clearSession(cookies: Cookies): void {
	cookies.delete(SESSION_COOKIE, { path: '/' });
}

// ─── OAuth state (CSRF) cookie ────────────────────────────────────────

export function generateOAuthState(): string {
	return randomBytes(16).toString('hex');
}

export function setOAuthStateCookie(cookies: Cookies, state: string): void {
	cookies.set(STATE_COOKIE, state, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: true,
		maxAge: STATE_TTL_SECONDS
	});
}

export function readOAuthStateCookie(cookies: Cookies): string | undefined {
	return cookies.get(STATE_COOKIE);
}

export function clearOAuthStateCookie(cookies: Cookies): void {
	cookies.delete(STATE_COOKIE, { path: '/' });
}
