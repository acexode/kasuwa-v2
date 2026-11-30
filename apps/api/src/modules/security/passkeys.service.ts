import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest, notFound, unauthorized } from './errors';

const CHALLENGE_TTL_MINUTES = 5;

function rp() {
  const origin = process.env.WEBAUTHN_ORIGIN ?? process.env.WEB_URL ?? 'http://localhost:3100';
  return { id: process.env.WEBAUTHN_RP_ID ?? new URL(origin).hostname, name: 'Kasuwa', origin };
}

@Injectable()
export class PasskeysService {
  constructor(private readonly db: DbService) {}

  async registrationOptions(userId: string) {
    const { id, name } = rp();
    return this.db.withGlobalTx(async (tx) => {
      const u = await row<{ email: string; name: string }>(tx, sql`select email, name from "user" where id = ${userId}`);
      if (!u) throw notFound('User');
      const existing = await rows<{ credential_id: string; transports: string[] }>(tx, sql`select credential_id, transports from user_passkey where user_id = ${userId}`);
      const opts = await generateRegistrationOptions({
        rpName: name,
        rpID: id,
        userName: u.email,
        userDisplayName: u.name || u.email,
        userID: new TextEncoder().encode(userId),
        attestationType: 'none',
        excludeCredentials: existing.map((c) => ({ id: c.credential_id, transports: c.transports })),
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
      });
      await tx.execute(sql`insert into auth_challenge (user_id, kind, challenge, expires_at) values (${userId}, 'webauthn_register', ${opts.challenge}, now() + make_interval(mins => ${CHALLENGE_TTL_MINUTES}))`);
      return opts;
    });
  }

  async register(userId: string, response: RegistrationResponseJSON, name?: string) {
    const { id, origin } = rp();
    return this.db.withGlobalTx(async (tx) => {
      const ch = await row<{ id: string; challenge: string }>(
        tx,
        sql`select id, challenge from auth_challenge where user_id = ${userId} and kind = 'webauthn_register' and consumed_at is null and expires_at > now() order by created_at desc limit 1 for update`,
      );
      if (!ch) throw badRequest('Registration expired; start again');
      await tx.execute(sql`update auth_challenge set consumed_at = now() where id = ${ch.id}`);
      const v = await verifyRegistrationResponse({ response, expectedChallenge: ch.challenge, expectedOrigin: origin, expectedRPID: id }).catch(() => null);
      if (!v?.verified) throw badRequest('Passkey could not be verified');
      const c = v.registrationInfo.credential;
      const saved = await row<{ id: string }>(
        tx,
        sql`insert into user_passkey (user_id, credential_id, public_key, counter, transports, name)
          values (${userId}, ${c.id}, ${Buffer.from(c.publicKey).toString('base64url')}, ${c.counter}, ${`{${(response.response.transports ?? []).join(',')}}`}::text[], ${(name ?? 'Passkey').slice(0, 60)}) returning id`,
      );
      return { id: saved!.id };
    });
  }

  /** Login step 1. With no `userId` it offers discoverable credentials (usernameless). Returns the challenge id to send back. */
  async authenticationOptions(userId?: string) {
    const { id } = rp();
    return this.db.withGlobalTx(async (tx) => {
      const creds = userId ? await rows<{ credential_id: string; transports: string[] }>(tx, sql`select credential_id, transports from user_passkey where user_id = ${userId}`) : [];
      const opts = await generateAuthenticationOptions({
        rpID: id,
        userVerification: 'preferred',
        allowCredentials: creds.map((c) => ({ id: c.credential_id, transports: c.transports })),
      });
      const ch = await row<{ id: string }>(tx, sql`insert into auth_challenge (user_id, kind, challenge, expires_at) values (${userId ?? null}, 'webauthn_login', ${opts.challenge}, now() + make_interval(mins => ${CHALLENGE_TTL_MINUTES})) returning id`);
      return { options: opts, challengeId: ch!.id };
    });
  }

  /** Login step 2. Returns the authenticated user id. The challenge is single-use, and the signature counter must advance. */
  async authenticate(challengeId: string, response: AuthenticationResponseJSON): Promise<{ userId: string }> {
    const { id, origin } = rp();
    return this.db.withGlobalTx(async (tx) => {
      const ch = await row<{ challenge: string }>(
        tx,
        sql`update auth_challenge set consumed_at = now() where id = ${challengeId} and kind = 'webauthn_login' and consumed_at is null and expires_at > now() returning challenge`,
      );
      if (!ch) throw unauthorized('Sign-in expired; try again');
      const key = await row<{ id: string; user_id: string; public_key: string; counter: string; transports: string[] }>(tx, sql`select * from user_passkey where credential_id = ${response.id}`);
      if (!key) throw unauthorized('Unknown passkey');
      const v = await verifyAuthenticationResponse({
        response,
        expectedChallenge: ch.challenge,
        expectedOrigin: origin,
        expectedRPID: id,
        credential: { id: response.id, publicKey: Buffer.from(key.public_key, 'base64url'), counter: Number(key.counter), transports: key.transports },
      }).catch(() => null);
      if (!v?.verified) throw unauthorized('Passkey could not be verified');
      await tx.execute(sql`update user_passkey set counter = ${v.authenticationInfo.newCounter}, last_used_at = now() where id = ${key.id}`);
      return { userId: key.user_id };
    });
  }

  async rename(userId: string, id: string, name: string): Promise<void> {
    const r = await this.db.withGlobalTx((tx) => row(tx, sql`update user_passkey set name = ${name.slice(0, 60)} where id = ${id} and user_id = ${userId} returning id`));
    if (!r) throw notFound('Passkey');
  }

  async remove(userId: string, id: string): Promise<void> {
    const r = await this.db.withGlobalTx((tx) => row(tx, sql`delete from user_passkey where id = ${id} and user_id = ${userId} returning id`));
    if (!r) throw notFound('Passkey');
  }
}
