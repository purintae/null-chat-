import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Copy } from 'lucide-react';
import { isUsernameFormat, usernameFromInput } from '@/shared/names';
import type { Peer } from '@/shared/types';
import { api, ApiError, type FriendLists } from '../api';
import { FriendActions } from '../components/FriendActions';
import { apiErrorText } from '../copy';
import { copyText } from '../lib/clipboard';
import { useRooms } from '../rooms';
import { useSession } from '../session';

const btn = 'rounded-md border border-neutral-300 px-3 py-1.5 text-sm disabled:opacity-40';

interface Props {
  onOpenRoom(roomId: string): void;
  /** Set after an `/add/:username` link was sent; shows "ส่งคำขอแล้ว". */
  addedNotice: boolean;
}

export function Friends({ onOpenRoom, addedNotice }: Props) {
  const { me } = useSession();
  const { friendsVersion, isOnline } = useRooms();
  const [lists, setLists] = useState<FriendLists | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(addedNotice);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      setLists(await api.friends());
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  // `friendsVersion` bumps on `friends.changed` and after a reconnect.
  useEffect(() => {
    void load();
  }, [load, friendsVersion]);

  useEffect(() => {
    if (addedNotice) setSent(true);
  }, [addedNotice]);

  async function add(e: FormEvent) {
    e.preventDefault();
    // Accepts a username, @username, or a pasted "ลิงก์ของฉัน" URL.
    const name = usernameFromInput(username);
    if (!name || busy) return;
    setSent(false);
    if (!isUsernameFormat(name)) {
      // Shape only — says nothing about whether the account exists.
      setError('ใส่ username เต็ม ๆ หรือวางลิงก์ของเพื่อน เช่น jean-k3x9pq');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.requestFriend(name);
      setSent(true);
      setUsername('');
    } catch (err) {
      // Same answer for unknown and known usernames, so nobody can probe which exist.
      if (err instanceof ApiError && err.status !== 429 && err.status < 500) {
        setSent(true);
        setUsername('');
      } else {
        setError(apiErrorText(err));
      }
    } finally {
      setBusy(false);
    }
  }

  async function run(fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (err) {
      setError(apiErrorText(err));
    }
    await load();
  }

  async function copyLink() {
    const ok = await copyText(`${location.origin}/add/${me.username}`);
    setCopied(ok);
    if (ok) setTimeout(() => setCopied(false), 2000);
  }

  const person = (p: Peer, actions: React.ReactNode, onClick?: () => void) => (
    <li key={p.userId} className="flex items-center gap-3 py-2">
      <span
        role="img"
        aria-label={isOnline(p) ? 'ออนไลน์' : 'ออฟไลน์'}
        className={`size-2.5 shrink-0 rounded-full ${isOnline(p) ? 'bg-green-500' : 'bg-neutral-300'}`}
      />
      {onClick ? (
        <button type="button" onClick={onClick} className="min-w-0 flex-1 text-left">
          <span className="block truncate font-medium">{p.profileName}</span>
          <span className="block truncate text-xs text-neutral-500">{p.username}</span>
        </button>
      ) : (
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{p.profileName}</span>
          <span className="block truncate text-xs text-neutral-500">{p.username}</span>
        </span>
      )}
      <span className="flex shrink-0 gap-2">{actions}</span>
    </li>
  );

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="add-friend">
        <h2 id="add-friend" className="mb-2 font-semibold">
          เพิ่มเพื่อน
        </h2>
        <form onSubmit={add} className="flex gap-2">
          <label htmlFor="friend-username" className="sr-only">
            username หรือลิงก์ของเพื่อน
          </label>
          <input
            id="friend-username"
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
              setError(null);
            }}
            placeholder="username หรือลิงก์ของเพื่อน"
            autoCapitalize="none"
            autoCorrect="off"
            className="min-w-0 flex-1 rounded-md border border-neutral-300 px-3 py-2 text-base"
          />
          <button type="submit" disabled={!usernameFromInput(username) || busy} className="rounded-md bg-black px-4 py-2 text-white disabled:opacity-40">
            เพิ่ม
          </button>
        </form>
        <p role="status" className="mt-1 min-h-5 text-sm text-green-700">
          {sent ? 'ส่งคำขอแล้ว' : ''}
        </p>
        <p role="alert" className="min-h-5 text-sm text-red-600">
          {error}
        </p>
        <button type="button" onClick={() => void copyLink()} className={`${btn} inline-flex items-center gap-2`}>
          <Copy size={14} aria-hidden="true" />
          {copied ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์ของฉัน'}
        </button>
      </section>

      {loadError && !lists && (
        <div>
          <p>โหลดรายชื่อไม่สำเร็จ</p>
          <button type="button" className="underline" onClick={() => void load()}>
            ลองใหม่
          </button>
        </div>
      )}

      {lists && (
        <>
          <section aria-labelledby="friends-h">
            <h2 id="friends-h" className="font-semibold">
              เพื่อน
            </h2>
            {lists.friends.length === 0 ? (
              <p className="py-2 text-sm text-neutral-500">ยังไม่มีเพื่อน</p>
            ) : (
              <ul>
                {lists.friends.map((p) =>
                  person(
                    p,
                    <FriendActions
                      peer={p}
                      onRemove={() => run(() => api.removeFriend(p.userId))}
                      onBlock={() => run(() => api.blockUser(p.userId))}
                    />,
                    p.roomId ? () => onOpenRoom(p.roomId!) : undefined,
                  ),
                )}
              </ul>
            )}
          </section>

          {lists.incoming.length > 0 && (
            <section aria-labelledby="incoming-h">
              <h2 id="incoming-h" className="font-semibold">
                คำขอที่ได้รับ
              </h2>
              <ul>
                {lists.incoming.map((p) =>
                  person(
                    p,
                    <>
                      <button type="button" className={btn} onClick={() => void run(() => api.acceptFriend(p.userId))}>
                        รับ
                      </button>
                      <button type="button" className={btn} onClick={() => void run(() => api.declineFriend(p.userId))}>
                        ปฏิเสธ
                      </button>
                      <button type="button" className={btn} onClick={() => void run(() => api.blockUser(p.userId))}>
                        บล็อก
                      </button>
                    </>,
                  ),
                )}
              </ul>
            </section>
          )}

          {lists.outgoing.length > 0 && (
            <section aria-labelledby="outgoing-h">
              <h2 id="outgoing-h" className="font-semibold">
                คำขอที่ส่งแล้ว
              </h2>
              <ul>{lists.outgoing.map((p) => person(p, null))}</ul>
            </section>
          )}

          {lists.blocked.length > 0 && (
            <section aria-labelledby="blocked-h">
              <h2 id="blocked-h" className="font-semibold">
                บล็อกไว้
              </h2>
              <ul>
                {lists.blocked.map((p) =>
                  person(
                    p,
                    <button type="button" className={btn} onClick={() => void run(() => api.unblockUser(p.userId))}>
                      ยกเลิกการบล็อก
                    </button>,
                  ),
                )}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
