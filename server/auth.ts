import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Config } from './config.ts';
import { Problem } from './engine.ts';

const COOKIE = 'slotkeeper';
const HOURS = 12;

const same = (a: string, b: string) => {
  const hash = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(hash(a), hash(b));
};

/** Signed sessions with nothing stored. Changing the password signs everyone out. */
export function createAuth(config: Config) {
  const sign = (expires: string) => createHmac('sha256', `${config.sessionSecret}:${config.adminPassword}`).update(`admin:${expires}`).digest('base64url');
  const options = { httpOnly: true, sameSite: 'strict' as const, secure: config.production, path: '/' };

  const signedIn = (req: Request) => {
    const raw = req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? '';
    const [expires = '', sig = ''] = raw.split('.');
    return Number(expires) > Date.now() && same(sig, sign(expires));
  };
  return {
    signedIn,
    check(email: string, password: string) {
      const [a, b] = [same(email.trim().toLowerCase(), config.adminEmail), same(password, config.adminPassword)];
      return Boolean(config.adminEmail && config.adminPassword) && a && b;
    },
    start(res: Response) {
      const expires = String(Date.now() + HOURS * 3_600_000);
      res.cookie(COOKIE, `${expires}.${sign(expires)}`, { ...options, maxAge: HOURS * 3_600_000 });
    },
    end: (res: Response) => res.clearCookie(COOKIE, options),
    require(req: Request, _res: Response, next: NextFunction) {
      if (!signedIn(req)) throw new Problem(401, 'signed_out', 'Please sign in.');
      next();
    },
  };
}
