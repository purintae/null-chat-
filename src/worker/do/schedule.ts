import { MESSAGE_MAX, SCHEDULE_LATE_MS, SCHEDULE_MAX_MS, SCHEDULED_MAX } from '../../shared/limits';
import type { ScheduledMessage } from '../../shared/protocol';
import type { Env } from '../env';
import { healRoom } from '../friends/service';
import { UUID_RE, type ChatRoom } from './chatroom';

export type ScheduleReason = 'invalid' | 'not_allowed' | 'not_found' | 'full' | 'sent' | 'unavailable';
export type ScheduleResult = { ok: true; items: ScheduledMessage[] } | { ok: false; reason: ScheduleReason };

export interface ScheduleInput {
  id: string;
  roomId: string;
  peerId: string | null;
  text: string;
  replyToId: string | null;
  sendAt: number;
}

interface Row extends Record<string, SqlStorageValue> {
  id: string;
  room_id: string;
  peer_id: string | null;
  text: string;
  reply_to_id: string | null;
  /** The time the sender chose. */
  send_at: number;
  /** The time of the next try. */
  next_at: number;
  state: ScheduledMessage['state'];
  created_at: number;
}

/** How a try ended; `unsure`: the room may have the message or not. */
type Outcome = 'sent' | 'failed' | 'unsure';

/** Rows one alarm tries; the next alarm takes the rest. */
const ROUND_MAX = 20;
const RETRY_MIN_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;
/** The furthest time is chosen by the device's clock, and the request takes a moment. */
const CLOCK_SLACK_MS = 60_000;

const refused = (reason: ScheduleReason): ScheduleResult => ({ ok: false, reason });
const validText = (text: string): boolean => text.trim() !== '' && text.length <= MESSAGE_MAX;
const validTime = (at: number, now: number): boolean =>
  Number.isSafeInteger(at) && at > now && at <= now + SCHEDULE_MAX_MS + CLOCK_SLACK_MS;
/** The later it is, the longer the wait: half of what has passed, so nothing has to count the tries. */
const retryAt = (sendAt: number, now: number): number =>
  now + Math.min(Math.max(Math.round((now - sendAt) / 2), RETRY_MIN_MS), RETRY_MAX_MS);
/** Only the event's name: an error may quote the message, the room or the id. */
const logFailure = (event: string): void => console.error(JSON.stringify({ event }));

/**
 * One person's messages that wait for their time, in their hub's own SQLite, and the hub's alarm.
 *
 * Two promises. A message is never sent twice: every try uses the same id, which the room takes once. And what
 * was reported as cancelled or changed is so: a room can store a message and lose its answer, so a row that was
 * tried is changed only after the room has said that it does not have it (`known`).
 *
 * The table and the alarm always change in the same step (no `await` in between), so they are stored together.
 */
export class Schedule {
  /** How a room is reached. Tests replace it. */
  roomOf: (roomId: string) => { send: ChatRoom['send']; sendState: ChatRoom['sendState'] } = (roomId) =>
    this.env.CHAT_ROOM.get(this.env.CHAT_ROOM.idFromName(roomId));

  private readonly sql: SqlStorage;
  /** The tries that have not ended, by message id. They never reject. */
  private readonly running = new Map<string, Promise<Outcome>>();
  /** How many times an id was tried or cancelled by this hub: if it moved, what a room said before is out of date. */
  private readonly moves = new Map<string, number>();
  private round?: Promise<void>;

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
    private readonly on: {
      userId(): string | undefined;
      revoked(): boolean;
      changed(roomId: string): Promise<void>;
      failed(row: { id: string; roomId: string; peerId: string | null }): Promise<void>;
    },
  ) {
    this.sql = ctx.storage.sql;
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS scheduled (
         id TEXT PRIMARY KEY, room_id TEXT NOT NULL, peer_id TEXT, text TEXT NOT NULL, reply_to_id TEXT,
         send_at INTEGER NOT NULL, next_at INTEGER NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL)`,
    );
    // Rows without an alarm: a version that has no `alarm()` ran in between (a rollback).
    if (this.earliest() !== null) void ctx.blockConcurrencyWhile(() => this.wake());
  }

  /** What waits in a room: the failed ones first, then by time. */
  list(roomId: string): ScheduledMessage[] {
    return this.sql
      .exec<Row>("SELECT * FROM scheduled WHERE room_id = ? ORDER BY state != 'failed', send_at, created_at, id", roomId)
      .toArray()
      .map((r) => ({
        id: r.id,
        roomId: r.room_id,
        text: r.text,
        replyToId: r.reply_to_id,
        sendAt: r.send_at,
        createdAt: r.created_at,
        state: r.state,
      }));
  }

  /** Schedules a message. The id of one that still waits replaces it, text and time, so a retry is safe. */
  async put(i: ScheduleInput): Promise<ScheduleResult> {
    if (!UUID_RE.test(i.id) || !validText(i.text) || !validTime(i.sendAt, Date.now())) return refused('invalid');
    const since = this.movesOf(i.id);
    let healed = false;
    for (;;) {
      const replaced = await this.known(i.id, (row) => {
        if (!row) return undefined;
        if (row.room_id !== i.roomId) return refused('invalid');
        this.sql.exec(
          "UPDATE scheduled SET peer_id = ?, text = ?, reply_to_id = ?, send_at = ?, next_at = ?, state = 'waiting' WHERE id = ?",
          i.peerId,
          i.text,
          i.replyToId,
          i.sendAt,
          i.sendAt,
          i.id,
        );
        return this.done(i.roomId);
      });
      if (replaced) return replaced;

      let room: { canSend: boolean; sent: boolean };
      try {
        room = await this.ask(i.roomId, i.id);
        if (!room.sent && !room.canSend && !healed) {
          // Closed, or it lost its members: the second answer tells.
          healed = true;
          await healRoom(this.env, i.roomId);
          continue;
        }
      } catch {
        return refused('unavailable');
      }
      if (room.sent) return refused('sent');
      // Another call put this id, and it was tried or cancelled, while the room was asked: this call is the older one.
      if (this.movesOf(i.id) !== since) return refused('unavailable');
      if (this.row(i.id)) continue; // another call put it just now: replace it
      if (!room.canSend) return refused('not_allowed');
      const { n } = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM scheduled WHERE room_id = ?', i.roomId).one();
      if (n >= SCHEDULED_MAX) return refused('full');
      this.sql.exec(
        `INSERT INTO scheduled (id, room_id, peer_id, text, reply_to_id, send_at, next_at, state, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting', ?)`,
        i.id,
        i.roomId,
        i.peerId,
        i.text,
        i.replyToId,
        i.sendAt,
        i.sendAt,
        Date.now(),
      );
      return this.done(i.roomId);
    }
  }

  /** Changes the text, the time, or both. A failed one waits again only when it gets a new time. */
  async patch(roomId: string, id: string, change: { text?: string; sendAt?: number }): Promise<ScheduleResult> {
    const { text, sendAt } = change;
    if (text === undefined && sendAt === undefined) return refused('invalid');
    if (text !== undefined && !validText(text)) return refused('invalid');
    if (sendAt !== undefined && !validTime(sendAt, Date.now())) return refused('invalid');
    return this.known(id, (row) => {
      if (row?.room_id !== roomId) return refused('not_found');
      if (text !== undefined) this.sql.exec('UPDATE scheduled SET text = ? WHERE id = ?', text, id);
      if (sendAt !== undefined) {
        this.sql.exec("UPDATE scheduled SET send_at = ?, next_at = ?, state = 'waiting' WHERE id = ?", sendAt, sendAt, id);
      }
      return this.done(roomId);
    });
  }

  async cancel(roomId: string, id: string): Promise<ScheduleResult> {
    return this.known(id, (row) => {
      if (row?.room_id !== roomId) return refused('not_found');
      this.moved(id);
      this.sql.exec('DELETE FROM scheduled WHERE id = ?', id);
      return this.done(roomId);
    });
  }

  /** Sends it now. When the room can not be reached, now is its time: it is tried again like any other. */
  async sendNow(roomId: string, id: string): Promise<ScheduleResult> {
    return this.known(id, async (row) => {
      if (row?.room_id !== roomId) return refused('not_found');
      const now = Date.now();
      this.sql.exec('UPDATE scheduled SET send_at = ?, next_at = ? WHERE id = ?', now, now, id);
      // Not told of a failure in the activity list: whoever asked for this gets the answer here.
      const outcome = await this.attempt({ ...row, send_at: now, next_at: now }, false);
      if (outcome === 'failed') return refused('not_allowed');
      return outcome === 'sent' ? { ok: true, items: this.list(roomId) } : refused('unavailable');
    });
  }

  /** Sends what is due, one by one, in the order of their times. Never throws: Cloudflare gives up on an alarm that does. */
  run(): Promise<void> {
    return (this.round ??= this.sendDue()
      .catch(() => logFailure('schedule-round-failed'))
      .finally(() => {
        this.round = undefined;
      }));
  }

  /** Sets the alarm to the earliest next try, or takes it away. The only place that touches the alarm. */
  async rearm(notBefore = 0): Promise<void> {
    const next = this.earliest();
    if (next === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.max(next, notBefore));
  }

  private async sendDue(): Promise<void> {
    try {
      // Those that have waited longest for a try, so 20 in trouble do not keep out the rest; then in sending order.
      const due = this.sql
        .exec<{ id: string }>(
          `SELECT id FROM (SELECT * FROM scheduled WHERE state != 'failed' AND next_at <= ?
                            ORDER BY next_at, created_at, id LIMIT ${ROUND_MAX})
            ORDER BY send_at, created_at, id`,
          Date.now(),
        )
        .toArray();
      for (const { id } of due) {
        // Read again: it may have been cancelled, changed or sent while the ones before it were tried.
        const row = this.row(id);
        if (!row || row.state === 'failed' || row.next_at > Date.now()) continue;
        // A send-now still waits for its room. Look again later: due now, it would ring the alarm in a loop.
        if (this.running.has(id)) this.set(id, row.state, retryAt(row.send_at, Date.now()));
        else await this.attempt(row, true);
      }
    } finally {
      await this.rearm();
    }
  }

  /** One try, registered so that every change to the row waits for its end. `tell`: a failure is reported to `on.failed`. */
  private attempt(row: Row, tell: boolean): Promise<Outcome> {
    this.moved(row.id);
    const attempt = this.tryOnce(row, tell)
      .catch((): Outcome => {
        logFailure('schedule-try-not-recorded');
        return 'unsure';
      })
      .finally(() => this.running.delete(row.id));
    this.running.set(row.id, attempt);
    return attempt;
  }

  private async tryOnce(row: Row, tell: boolean): Promise<Outcome> {
    const late = Date.now() - row.send_at > SCHEDULE_LATE_MS;
    // What a hub that dies during this try leaves behind: a row that is due again soon, and asked about first.
    this.set(row.id, late ? 'unsure' : 'sending', retryAt(row.send_at, Date.now()));
    await this.rearm();

    let outcome: Outcome;
    try {
      if (late) outcome = (await this.ask(row.room_id, row.id)).sent ? 'sent' : 'failed';
      else outcome = await this.send(row);
    } catch {
      logFailure('schedule-try-failed');
      outcome = 'unsure';
    }

    if (outcome === 'sent') {
      await this.drop(row);
    } else if (outcome === 'unsure') {
      this.set(row.id, 'unsure', retryAt(row.send_at, Date.now()));
      await this.changed(row.room_id);
    } else {
      const turned = this.set(row.id, 'failed', row.next_at);
      // Started in the same step as the change, so that a hub that dies has stored both or neither.
      const told = tell && turned ? this.on.failed({ id: row.id, roomId: row.room_id, peerId: row.peer_id }) : undefined;
      await Promise.all([this.changed(row.room_id), told]);
    }
    return outcome;
  }

  /** Asks the room to take the message, always with the same id. Throws when the room does. */
  private async send(row: Row): Promise<Outcome> {
    const room = this.roomOf(row.room_id);
    let replyToId = row.reply_to_id;
    let healed = false;
    for (;;) {
      const r = await room.send(this.on.userId()!, { id: row.id, text: row.text, ...(replyToId ? { replyToId } : {}) });
      if (r.ok) return 'sent';
      if (r.reason === 'not_found' && replyToId) {
        replyToId = null; // the original is gone from the room
      } else if (r.reason === 'not_allowed') {
        // Closed, or it lost its members: the second answer tells.
        if (healed) return 'failed';
        healed = true;
        await healRoom(this.env, row.room_id);
      } else {
        return 'unsure'; // the content was checked when it was scheduled: the room is being restored
      }
    }
  }

  /**
   * Calls `act` with the row once it is certain that the room does not have its message; without one when there
   * is none (sent, cancelled, or never there). `act` is called here, in the same step as the last check, and must
   * change the table before its first `await`: a caller that got the row back would go on a step later, when
   * another one that waited for the same try may have cancelled it, or begun to send it.
   */
  private async known<T>(id: string, act: (row: Row | undefined) => T | Promise<T>): Promise<T | ScheduleResult> {
    for (;;) {
      const running = this.running.get(id);
      if (running) {
        await running;
        continue;
      }
      const row = this.row(id);
      // `sending` with no try running: the hub died during it, so it is as unsure as `unsure`.
      if (!row || row.state === 'waiting' || row.state === 'failed') return act(row);
      const since = this.movesOf(id);
      let sent: boolean;
      try {
        ({ sent } = await this.ask(row.room_id, id));
      } catch {
        return refused('unavailable');
      }
      if (sent) await this.drop(row);
      // A try may have begun, and even ended, after the room answered.
      else if (this.movesOf(id) === since) return act(this.row(id));
    }
  }

  private ask(roomId: string, id: string): Promise<{ canSend: boolean; sent: boolean }> {
    return this.roomOf(roomId).sendState(this.on.userId()!, id);
  }

  /** The room has it: nothing waits any more. */
  private async drop(row: Row): Promise<void> {
    this.sql.exec('DELETE FROM scheduled WHERE id = ?', row.id);
    await this.changed(row.room_id);
  }

  /** After a change to the table, in the same step: the alarm, then the sender's devices. */
  private async changed(roomId: string): Promise<void> {
    await this.rearm();
    await this.on.changed(roomId);
  }

  private async done(roomId: string): Promise<ScheduleResult> {
    await this.changed(roomId);
    return { ok: true, items: this.list(roomId) };
  }

  private async wake(): Promise<void> {
    try {
      if ((await this.ctx.storage.getAlarm()) === null) await this.rearm();
    } catch {
      logFailure('schedule-wake-failed');
    }
  }

  private row(id: string): Row | undefined {
    return this.sql.exec<Row>('SELECT * FROM scheduled WHERE id = ?', id).toArray()[0];
  }

  /** Whether the row was there. */
  private set(id: string, state: Row['state'], nextAt: number): boolean {
    return this.sql.exec('UPDATE scheduled SET state = ?, next_at = ? WHERE id = ? RETURNING id', state, nextAt, id).toArray().length > 0;
  }

  private earliest(): number | null {
    return this.sql.exec<{ at: number | null }>("SELECT MIN(next_at) AS at FROM scheduled WHERE state != 'failed'").one().at;
  }

  private movesOf(id: string): number {
    return this.moves.get(id) ?? 0;
  }

  private moved(id: string): void {
    this.moves.set(id, this.movesOf(id) + 1);
  }
}
