import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isUsernameFormat, usernameFromInput } from '@/shared/names';
import type { Peer } from '@/shared/types';
import { api } from '../api';
import { apiErrorText } from '../copy';
import { requestLooksSent, sortPeople } from '../lib/friends';
import type { Route } from '../nav/routes';
import { useNav } from '../nav/NavProvider';
import { Avatar } from '../ui/Avatar';
import { BottomSheet } from '../ui/BottomSheet';
import { Button } from '../ui/Button';
import { ListRow } from '../ui/ListRow';
import { TextField } from '../ui/TextField';
import { toast } from '../ui/toast';
import { MyLink } from './MyLink';

export function PendingRequests({ people }: { people: Peer[] }) {
  const outgoing = useMemo(() => sortPeople(people), [people]);
  return outgoing.length ? (
    <ul>
      {outgoing.map((p) => (
        <li key={p.userId}>
          <ListRow leading={<Avatar name={p.profileName} avatarId={p.avatarId} size={48} />}
            title={p.profileName} subtitle={p.username + ' · รอตอบ'} />
        </li>
      ))}
    </ul>
  ) : <p className="text-secondary text-sub">ไม่มีคำขอที่รอตอบ</p>;
}

type SheetProps = { open: boolean; onClosed(): void };

export function FriendSheets({ route, outgoing, onSent, ...sheet }: SheetProps & {
  route: Extract<Route, { name: 'addFriend' }>;
  outgoing?: Peer[];
  onSent?(): void;
}) {
  const nav = useNav();
  if (route.pending) {
    return (
      <BottomSheet {...sheet} title="คำขอที่ส่งไปแล้ว" onClose={nav.back}>
        <PendingRequests people={outgoing ?? []} />
      </BottomSheet>
    );
  }
  return <RequestSheet {...sheet} initial={route.prefill ?? ''} focus={!!route.focus} onSent={onSent} />;
}

function RequestSheet({ initial, focus, onSent, ...sheet }: SheetProps & { initial: string; focus: boolean; onSent?(): void }) {
  const nav = useNav();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<ReactNode>(null);
  const [retry, setRetry] = useState(false);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  // System back can unmount this sheet while the server is answering.
  const open = useRef(sheet.open);
  useLayoutEffect(() => {
    open.current = sheet.open;
    return () => { open.current = false; };
  }, [sheet.open]);

  async function send() {
    if (!sheet.open || sending.current || !value.trim()) return;
    const username = usernameFromInput(value);
    if (!isUsernameFormat(username)) {
      setError('ใส่ username ให้ครบ หรือวางลิงก์ของเพื่อน เช่น ton-p2v8wd');
      input.current?.focus();
      return;
    }
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await api.requestFriend(username);
    } catch (err) {
      // Keep the same response for unknown accounts and blocked requests.
      if (!requestLooksSent(err)) {
        sending.current = false;
        setBusy(false);
        setRetry(true);
        setError(apiErrorText(err));
        return;
      }
    }
    if (open.current) {
      input.current?.blur();
      onSent?.();
      nav.back();
    }
    toast('ส่งคำขอถึง ' + username + ' แล้ว');
  }

  return (
    <BottomSheet {...sheet} title="เพิ่มเพื่อน" busy={busy} onClose={nav.back}
      initialFocus={focus ? () => input.current : undefined}>
      <div className="px-1 pb-1">
        <form noValidate className="flex flex-col gap-3" onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}>
          <TextField id="add-friend-username" ref={input} label="username หรือลิงก์ของเพื่อน"
            onFocus={(event) => {
              const field = event.currentTarget;
              if (focus && initial && value === initial) {
                requestAnimationFrame(() => {
                  if (field === document.activeElement && field.value === initial) field.setSelectionRange(initial.length, initial.length);
                });
              }
            }}
            placeholder="พิมพ์หรือวางที่นี่" value={value} readOnly={busy} error={error}
            autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="send"
            onChange={(next) => {
              setValue(next);
              setError(null);
              setRetry(false);
            }} />
          <Button full type="submit" disabled={!value.trim() || busy}
            label={busy ? 'กำลังส่ง…' : retry ? 'ลองใหม่' : 'ส่งคำขอ'} />
        </form>
        <div className="mt-4 border-t border-line pt-4 in-data-keyboard:hidden">
          <MyLink compact />
        </div>
      </div>
    </BottomSheet>
  );
}
