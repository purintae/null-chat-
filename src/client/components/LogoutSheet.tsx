import { useLayoutEffect, useRef, useState } from 'react';
import { LOGOUT_QUESTION } from '../lib/more';
import { useSession } from '../session';
import { BottomSheet } from '../ui/BottomSheet';
import { Button } from '../ui/Button';
import { useConfirm } from '../ui/confirm';
import { SetPasswordForm } from './SetPasswordSheet';

type Outcome = 'stay' | 'logout' | 'saved';

/** The last way in. Only an explicit logout action may end the session. */
export function LogoutSheet({ onClosed }: { onClosed(): void }) {
  const { logout } = useSession();
  const confirm = useConfirm();
  const [password, setPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const previousHeight = useRef<number | null>(null);
  const primary = () => body.current?.querySelector('button');

  function changeStep(next: boolean) {
    if (busy || outcome) return;
    previousHeight.current = body.current?.offsetHeight ?? null;
    setPassword(next);
  }

  useLayoutEffect(() => {
    const el = body.current;
    const from = previousHeight.current;
    if (!el || from === null) return;
    previousHeight.current = null;
    (password ? input.current : primary())?.focus({ preventScroll: true });
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    el.animate?.([
      { height: from + 'px', transform: 'translateX(' + (password ? 32 : -32) + 'px)', opacity: 0 },
      { height: el.offsetHeight + 'px', transform: 'translateX(0)', opacity: 1 },
    ], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }, [password]);

  // Wait for the drawer to release its focus trap before presenting the dialog.
  async function finish() {
    const signOut = outcome === 'logout' || (outcome === 'saved' && await confirm({
      ...LOGOUT_QUESTION,
      title: 'ตั้งรหัสผ่านสำเร็จแล้ว',
      body: 'ต้องการออกจากระบบเครื่องนี้เลยไหม?',
    }));
    if (signOut) await logout();
    onClosed();
  }

  const cancel = () => setOutcome('stay');
  return (
    <BottomSheet open={!outcome} title={password ? 'ตั้งรหัสผ่าน' : 'ออกแล้วอาจกลับเข้ามาไม่ได้'}
      busy={busy} onBack={password ? () => changeStep(false) : undefined}
      initialFocus={primary} onClose={cancel} onClosed={() => void finish()}>
      <div ref={body} inert={!!outcome}>
        {password ? (
          <SetPasswordForm input={input} setBusy={setBusy} onDone={() => setOutcome('saved')} />
        ) : (
          <div className="flex flex-col gap-3">
            <p className="mb-1 text-secondary text-sub">
              คุณยังไม่ได้ตั้งรหัสผ่าน หากออกจากระบบตอนนี้ อาจต้องขอโค้ดจาก admin เพื่อกลับเข้าใช้งาน
            </p>
            <Button full label="ตั้งรหัสผ่านก่อน" onClick={() => changeStep(true)} />
            <Button full kind="secondary" className="text-danger!" label="ออกจากระบบ" onClick={() => setOutcome('logout')} />
            <Button full kind="ghost" label="ยกเลิก" onClick={cancel} />
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
