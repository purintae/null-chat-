import { Check } from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { isUsernameFormat, usernameFromInput } from '@/shared/names';
import { api } from '../api';
import { MyLink, SECTION_TITLE } from '../components/MyLink';
import { apiErrorText } from '../copy';
import { requestLooksSent, sortPeople } from '../lib/friends';
import { useNav } from '../nav/NavProvider';
import { useFriendLists } from '../useFriendLists';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { ListRow } from '../ui/ListRow';
import { Screen } from '../ui/Screen';
import { TextField } from '../ui/TextField';
import { NavBar } from '../ui/TopBar';

/**
 * The only error the field shows about a username: its shape, never whether it exists. The example
 * is kept on one line (a browser would break it after its hyphen).
 */
const FORMAT_ERROR = (
  <>
    ใส่ username เต็ม ๆ หรือวางลิงก์ของเพื่อน เช่น <span className="whitespace-nowrap">jean-k3x9pq</span>
  </>
);

/**
 * "เพิ่มเพื่อน", `/friends/add` (spec 6.3, Figma 06), from the friends tab's + and the empty
 * states. My link first (the main way in): share it or copy it. Then a username, an @username or a
 * pasted link (`usernameFromInput`), whose answer is always "ส่งคำขอถึง … แล้ว", so nobody can probe
 * which usernames exist. Then the requests I sent that wait for an answer.
 */
export function AddFriend() {
  const nav = useNav();
  const { lists, reload } = useFriendLists();
  const [input, setInput] = useState(nav.route.name === 'addFriend' ? nav.route.prefill ?? '' : '');
  const [error, setError] = useState<ReactNode>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const busy = useRef(false);

  const outgoing = useMemo(() => sortPeople(lists?.outgoing ?? []), [lists]);

  async function send() {
    if (busy.current) return;
    const username = usernameFromInput(input);
    if (!isUsernameFormat(username)) {
      setSentTo(null);
      setError(FORMAT_ERROR);
      return;
    }
    busy.current = true;
    setError(null);
    try {
      try {
        await api.requestFriend(username);
      } catch (err) {
        // The same answer for an account that exists and one that doesn't; only no answer at all is an error.
        if (!requestLooksSent(err)) {
          setSentTo(null);
          setError(apiErrorText(err));
          return;
        }
      }
      setSentTo(username);
      setInput('');
      void reload();
    } finally {
      busy.current = false;
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void send();
  }

  return (
    <Screen bar={<NavBar onBack={nav.back} title="เพิ่มเพื่อน" />}>
      <MyLink />

      <hr className="mx-[16px] mt-[12px] border-line" />

      <section aria-labelledby="add-by-username" className="px-[16px] pt-[16px] pb-[8px]">
        <h2 id="add-by-username" className={SECTION_TITLE}>
          username หรือลิงก์ของเพื่อน
        </h2>
        <form onSubmit={onSubmit} noValidate className="mt-[8px]">
          <TextField
            id="add-friend-username"
            label="username หรือลิงก์ของเพื่อน"
            hideLabel
            placeholder="username หรือลิงก์ของเพื่อน"
            value={input}
            onChange={(v) => {
              setInput(v);
              if (error) setError(null);
            }}
            error={error}
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="send"
            // On a 375 px screen the placeholder is a little wider than the field: end it with "…".
            className="[&_input]:text-ellipsis"
            action={
              <Button
                type="submit"
                label="ส่งคำขอ"
                disabled={!input.trim()}
                // A press also submits the form; handled here so the button holds its pending look.
                onClick={(event) => {
                  event.preventDefault();
                  return send();
                }}
              />
            }
          />
        </form>
        {/* Always in the page, so the answer is read out when it appears. */}
        <p role="status" className="text-caption text-ink">
          {sentTo && (
            <span className="mt-[8px] flex items-start gap-[8px]">
              <Check aria-hidden className="mt-px size-[16px] shrink-0" />
              <span className="[overflow-wrap:anywhere]">ส่งคำขอถึง {sentTo} แล้ว</span>
            </span>
          )}
        </p>
      </section>

      {outgoing.length > 0 && (
        <section aria-labelledby="sent-requests" className="pt-[16px]">
          <h2 id="sent-requests" className={`px-[16px] ${SECTION_TITLE}`}>
            คำขอที่ส่งไปแล้ว
          </h2>
          <ul className="mt-[4px]">
            {outgoing.map((p) => (
              <li key={p.userId}>
                <ListRow leading={<Avatar name={p.profileName} avatarId={p.avatarId} size={48} />} title={p.profileName} subtitle={`${p.username} · รอตอบ`} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </Screen>
  );
}
