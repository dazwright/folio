import { createVerify } from 'node:crypto';
import { ServiceError } from './geminiService.js';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0954298629';
const EXPECTED_ISSUER = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
const CLOCK_SKEW_SECONDS = 60;

interface CachedCerts {
  certs: Record<string, string>;
  expiresAt: number;
}

let certCache: CachedCerts | null = null;

interface FirebaseJwtHeader {
  alg?: string;
  kid?: string;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
  emailVerified: boolean;
}

interface FirebaseJwtPayload {
  aud?: string;
  iss?: string;
  sub?: string;
  exp?: number;
  iat?: number;
  auth_time?: number;
  email?: string;
  email_verified?: boolean;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const raw = Buffer.from(padded, 'base64').toString('utf8');
  return JSON.parse(raw) as T;
}

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 3600;
  const match = cacheControl.match(/max-age=(\d+)/i);
  if (!match) return 3600;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 60 ? parsed : 3600;
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && certCache.expiresAt > now) {
    return certCache.certs;
  }

  const response = await fetch(GOOGLE_CERTS_URL, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new ServiceError(503, 'Unable to verify authentication keys right now. Please try again.');
  }

  const certs = (await response.json()) as Record<string, string>;
  const maxAgeSec = parseMaxAgeSeconds(response.headers.get('cache-control'));
  certCache = {
    certs,
    expiresAt: now + maxAgeSec * 1000,
  };
  return certs;
}

function getAllowedEmails(): Set<string> | null {
  const raw = (process.env.ALLOWED_USER_EMAILS || '').trim();
  if (!raw) return null;
  const emails = raw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return emails.length > 0 ? new Set(emails) : null;
}

/**
 * Verifies a Firebase Auth ID token from an `Authorization: Bearer <token>` header
 * using Google's official RS256 x509 public keys and strict claim checks.
 */
export async function requireFirebaseAuth(
  authorizationHeader: string | null | undefined
): Promise<VerifiedFirebaseUser> {
  if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) {
    throw new ServiceError(401, 'Authentication required. Please sign in to Folio.');
  }

  const token = authorizationHeader.slice('Bearer '.length).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new ServiceError(401, 'Invalid authentication token. Please sign in again.');
  }

  const [headerB64, payloadB64, signatureB64] = parts;

  let header: FirebaseJwtHeader;
  let payload: FirebaseJwtPayload;
  try {
    header = decodeBase64UrlJson<FirebaseJwtHeader>(headerB64);
    payload = decodeBase64UrlJson<FirebaseJwtPayload>(payloadB64);
  } catch {
    throw new ServiceError(401, 'Malformed authentication token. Please sign in again.');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new ServiceError(401, 'Unsupported authentication token signature.');
  }

  let certs = await fetchGooglePublicCerts(false);
  let cert = certs[header.kid];
  if (!cert) {
    certs = await fetchGooglePublicCerts(true);
    cert = certs[header.kid];
  }
  if (!cert) {
    throw new ServiceError(401, 'Authentication key not recognized. Please sign in again.');
  }

  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signatureBytes = Buffer.from(
    signatureB64.replace(/-/g, '+').replace(/_/g, '/'),
    'base64'
  );
  if (!verifier.verify(cert, signatureBytes)) {
    throw new ServiceError(401, 'Invalid authentication token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID || payload.iss !== EXPECTED_ISSUER) {
    throw new ServiceError(401, 'Authentication token is not valid for this application.');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new ServiceError(401, 'Authentication token is missing user identity.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new ServiceError(401, 'Your session expired. Please refresh and try again.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + CLOCK_SKEW_SECONDS) {
    throw new ServiceError(401, 'Authentication token issue time is invalid.');
  }
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + CLOCK_SKEW_SECONDS) {
    throw new ServiceError(401, 'Authentication time is invalid.');
  }
  if (payload.email_verified !== true) {
    throw new ServiceError(403, 'A verified Google account is required to use recognition.');
  }

  const allowedEmails = getAllowedEmails();
  if (allowedEmails) {
    const normalizedEmail = (payload.email || '').trim().toLowerCase();
    if (!normalizedEmail || !allowedEmails.has(normalizedEmail)) {
      throw new ServiceError(403, 'This Google account is not authorized to use Folio recognition.');
    }
  }

  return {
    uid: payload.sub,
    email: payload.email,
    emailVerified: true,
  };
}
