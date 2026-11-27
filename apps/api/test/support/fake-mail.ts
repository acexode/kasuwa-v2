import { createServer, type Server, type Socket } from 'node:net';
import { SMTPServer } from 'smtp-server';
import { simpleParser } from 'mailparser';

/** In-process IMAP server: just enough of RFC 3501 for imapflow (login, list, select, uid search/fetch/store/move). */
export type FakeMessage = { uid: number; raw: string; flags: Set<string> };
export type FakeMailbox = { name: string; specialUse?: string; uidValidity: number; nextUid: number; messages: FakeMessage[] };

export class FakeImapServer {
  readonly boxes = new Map<string, FakeMailbox>();
  private server!: Server;
  port = 0;
  readonly users = new Map<string, string>();

  constructor() {
    this.addBox('INBOX');
    this.addBox('Archive', '\\Archive');
  }

  addBox(name: string, specialUse?: string): FakeMailbox {
    const b: FakeMailbox = { name, specialUse, uidValidity: 1000 + this.boxes.size, nextUid: 1, messages: [] };
    this.boxes.set(name, b);
    return b;
  }

  deliver(raw: string, box = 'INBOX', flags: string[] = []): number {
    const b = this.boxes.get(box)!;
    const uid = b.nextUid++;
    b.messages.push({ uid, raw, flags: new Set(flags) });
    return uid;
  }

  async start(): Promise<void> {
    this.server = createServer((sock) => this.session(sock));
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.port = (this.server.address() as { port: number }).port;
  }

  async stop(): Promise<void> {
    await new Promise<void>((r) => this.server.close(() => r()));
  }

  private session(sock: Socket): void {
    let buf = Buffer.alloc(0);
    let authed = false;
    let selected: FakeMailbox | null = null;
    const send = (s: string): void => {
      sock.write(s + '\r\n');
    };
    sock.on('error', () => undefined);
    send('* OK [CAPABILITY IMAP4rev1 MOVE UIDPLUS] ready');
    sock.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        const i = buf.indexOf('\r\n');
        if (i < 0) return;
        const line = buf.subarray(0, i).toString('utf8');
        buf = buf.subarray(i + 2);
        handle(line);
      }
    });

    const args = (s: string): string[] => [...s.matchAll(/"((?:[^"\\]|\\.)*)"|\(([^)]*)\)|(\S+)/g)].map((m) => m[1] ?? (m[2] !== undefined ? `(${m[2]})` : m[3]!));

    const range = (spec: string, b: FakeMailbox): FakeMessage[] => {
      const max = Math.max(0, ...b.messages.map((m) => m.uid));
      const sets = spec.split(',').map((p) => {
        const [a, z] = p.split(':');
        const lo = a === '*' ? max : Number(a);
        const hi = z === undefined ? lo : z === '*' ? max : Number(z);
        return [Math.min(lo, hi), Math.max(lo, hi)] as const;
      });
      return b.messages.filter((m) => sets.some(([lo, hi]) => m.uid >= lo && m.uid <= hi));
    };

    const handle = (line: string): void => {
      const [tag, cmdRaw, ...rest] = args(line);
      const cmd = (cmdRaw ?? '').toUpperCase();
      const ok = (msg = 'done') => send(`${tag} OK ${msg}`);
      if (cmd === 'CAPABILITY') { send('* CAPABILITY IMAP4rev1 MOVE UIDPLUS'); return ok(); }
      if (cmd === 'NOOP' || cmd === 'CHECK') return ok();
      if (cmd === 'LOGOUT') { send('* BYE'); ok(); sock.end(); return; }
      if (cmd === 'LOGIN') {
        if (this.users.get(rest[0]!) === rest[1]) { authed = true; return ok('LOGIN completed'); }
        return send(`${tag} NO [AUTHENTICATIONFAILED] invalid credentials`);
      }
      if (!authed) return send(`${tag} NO not authenticated`);
      if (cmd === 'LSUB') return ok();
      if (cmd === 'LIST') {
        if (rest[1] === '') {
          send('* LIST (\\Noselect) "/" ""');
          return ok();
        }
        for (const b of this.boxes.values()) send(`* LIST (\\HasNoChildren${b.specialUse ? ' ' + b.specialUse : ''}) "/" "${b.name}"`);
        return ok();
      }
      if (cmd === 'SELECT' || cmd === 'EXAMINE') {
        const b = this.boxes.get(rest[0]!);
        if (!b) return send(`${tag} NO no such mailbox`);
        selected = b;
        send(`* ${b.messages.length} EXISTS`);
        send('* 0 RECENT');
        send(`* OK [UIDVALIDITY ${b.uidValidity}] ok`);
        send(`* OK [UIDNEXT ${b.nextUid}] ok`);
        send('* FLAGS (\\Seen \\Answered \\Flagged \\Deleted \\Draft)');
        return send(`${tag} OK [READ-WRITE] selected`);
      }
      if (cmd === 'CLOSE' || cmd === 'UNSELECT') { selected = null; return ok(); }
      if (cmd === 'STATUS') {
        const b = this.boxes.get(rest[0]!)!;
        send(`* STATUS "${b.name}" (MESSAGES ${b.messages.length} UIDNEXT ${b.nextUid} UIDVALIDITY ${b.uidValidity})`);
        return ok();
      }
      if (cmd === 'UID') {
        const sub = (rest[0] ?? '').toUpperCase();
        if (!selected) return send(`${tag} NO no mailbox selected`);
        const b = selected;
        if (sub === 'SEARCH') {
          // supports `UID <range>` and `ALL`
          const i = rest.findIndex((x) => x.toUpperCase() === 'UID');
          const hits = i >= 0 && rest[i + 1] ? range(rest[i + 1]!, b) : b.messages;
          send(`* SEARCH ${hits.map((m) => m.uid).join(' ')}`.trimEnd());
          return ok();
        }
        if (sub === 'FETCH') {
          for (const m of range(rest[1]!, b)) {
            const body = Buffer.from(m.raw, "utf8");
            sock.write(`* ${b.messages.indexOf(m) + 1} FETCH (UID ${m.uid} FLAGS (${[...m.flags].join(' ')}) BODY[] {${body.length}}\r\n`);
            sock.write(body);
            sock.write(')\r\n');
          }
          return ok();
        }
        if (sub === 'STORE') {
          const mode = (rest[2] ?? '').toUpperCase();
          const flags = (rest[3] ?? '').replace(/[()]/g, '').split(/\s+/).filter(Boolean);
          for (const m of range(rest[1]!, b)) {
            for (const f of flags) {
              if (mode.startsWith('-')) m.flags.delete(f);
              else m.flags.add(f);
            }
            send(`* ${b.messages.indexOf(m) + 1} FETCH (UID ${m.uid} FLAGS (${[...m.flags].join(' ')}))`);
          }
          return ok();
        }
        if (sub === 'MOVE' || sub === 'COPY') {
          const dest = this.boxes.get(rest[2]!);
          if (!dest) return send(`${tag} NO no such mailbox`);
          for (const m of range(rest[1]!, b)) {
            dest.messages.push({ uid: dest.nextUid++, raw: m.raw, flags: new Set(m.flags) });
            if (sub === 'MOVE') b.messages.splice(b.messages.indexOf(m), 1);
          }
          return ok();
        }
      }
      return send(`${tag} BAD unsupported ${cmd}`);
    };
  }
}

export type CapturedMail = { from: string; to: string[]; raw: string };

/** In-process SMTP server with AUTH PLAIN/LOGIN; optionally delivers into a FakeImapServer inbox. */
export class FakeSmtpServer {
  readonly received: CapturedMail[] = [];
  readonly users = new Map<string, string>();
  port = 0;
  private server!: SMTPServer;

  constructor(private readonly imap?: FakeImapServer) {}

  async start(): Promise<void> {
    this.server = new SMTPServer({
      authOptional: false,
      allowInsecureAuth: true,
      disabledCommands: ['STARTTLS'],
      onAuth: (auth, _s, cb) => {
        if (this.users.get(auth.username ?? '') === auth.password) cb(null, { user: auth.username });
        else cb(new Error('Invalid username or password'));
      },
      onData: (stream, session, cb) => {
        const chunks: Buffer[] = [];
        stream.on('data', (c: Buffer) => chunks.push(c));
        stream.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          this.received.push({ from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '', to: session.envelope.rcptTo.map((r) => r.address), raw });
          this.imap?.deliver(raw);
          cb();
        });
      },
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.port = (this.server.server.address() as { port: number }).port;
  }

  async stop(): Promise<void> {
    await new Promise<void>((r) => this.server.close(() => r()));
  }

  async lastParsed() {
    return simpleParser(this.received[this.received.length - 1]!.raw);
  }
}

export function rfc822(o: { from: string; to: string; subject: string; body: string; messageId?: string; inReplyTo?: string; references?: string; date?: Date; extra?: string[] }): string {
  return [
    `From: ${o.from}`,
    `To: ${o.to}`,
    `Subject: ${o.subject}`,
    `Date: ${(o.date ?? new Date()).toUTCString()}`,
    `Message-ID: <${o.messageId ?? `${Math.random().toString(36).slice(2)}@test`}>`,
    ...(o.inReplyTo ? [`In-Reply-To: <${o.inReplyTo}>`] : []),
    ...(o.references ? [`References: ${o.references}`] : []),
    ...(o.extra ?? []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    o.body,
    '',
  ].join('\r\n');
}
