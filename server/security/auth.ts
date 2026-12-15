import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface ActiveSession {
  sessionId: string;
  csrfToken: string;
  createdAt: number;
  lastSeenAt: number;
}

export class LocalAuthManager {
  private unlockToken: string;
  private bootstrapToken: string;
  private bootstrapExpiresAt: number;
  private bootstrapConsumed = false;
  private readonly sessions = new Map<string, ActiveSession>();
  private readonly tokenFilePath: string;
  private readonly sessionTtlMs = 12 * 60 * 60 * 1000; // 12 hours

  constructor(tokenFilePath: string) {
    this.tokenFilePath = tokenFilePath;
    this.unlockToken = this.generateRandomToken(24);
    this.bootstrapToken = this.generateRandomToken(32);
    this.bootstrapExpiresAt = Date.now() + 5 * 60 * 1000; // 5 minutes for initial launcher boot
    this.persistUnlockToken();
  }

  private generateRandomToken(bytes: number): string {
    return crypto.randomBytes(bytes).toString('base64url');
  }

  private persistUnlockToken(): void {
    fs.mkdirSync(path.dirname(this.tokenFilePath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.tokenFilePath, `${this.unlockToken}\n`, { encoding: 'utf8', mode: 0o600 });
  }

  public getUnlockToken(): string {
    return this.unlockToken;
  }

  public getBootstrapToken(): string {
    return this.bootstrapToken;
  }

  public verifyUnlockToken(candidate: string): boolean {
    if (!candidate || candidate.length > 256) return false;
    return this.safeCompare(candidate.trim(), this.unlockToken);
  }

  public consumeBootstrapToken(candidate: string): ActiveSession | null {
    if (!candidate || candidate.length > 256) return null;
    if (this.bootstrapConsumed || Date.now() > this.bootstrapExpiresAt) {
      return null;
    }
    if (!this.safeCompare(candidate.trim(), this.bootstrapToken)) {
      return null;
    }
    this.bootstrapConsumed = true;
    return this.createSession();
  }

  public createSession(): ActiveSession {
    this.pruneExpiredSessions();
    const session: ActiveSession = {
      sessionId: this.generateRandomToken(32),
      csrfToken: this.generateRandomToken(24),
      createdAt: Date.now(),
      lastSeenAt: Date.now(),
    };
    this.sessions.set(session.sessionId, session);
    return session;
  }

  public getSession(sessionId: string | undefined): ActiveSession | null {
    if (!sessionId) return null;
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    if (Date.now() - session.createdAt > this.sessionTtlMs) {
      this.sessions.delete(sessionId);
      return null;
    }
    session.lastSeenAt = Date.now();
    return session;
  }

  public verifyCsrf(session: ActiveSession, candidateToken: string | undefined): boolean {
    if (!candidateToken) return false;
    return this.safeCompare(candidateToken, session.csrfToken);
  }

  public revokeSession(sessionId: string | undefined): void {
    if (sessionId) {
      this.sessions.delete(sessionId);
    }
  }

  public rotateAllSecrets(): { newUnlockToken: string; newSession: ActiveSession } {
    this.sessions.clear();
    this.unlockToken = this.generateRandomToken(24);
    this.bootstrapConsumed = true;
    this.persistUnlockToken();
    const newSession = this.createSession();
    return { newUnlockToken: this.unlockToken, newSession };
  }

  private pruneExpiredSessions(): void {
    const now = Date.now();
    for (const [id, session] of this.sessions.entries()) {
      if (now - session.createdAt > this.sessionTtlMs) {
        this.sessions.delete(id);
      }
    }
  }

  private safeCompare(a: string, b: string): boolean {
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  }
}
