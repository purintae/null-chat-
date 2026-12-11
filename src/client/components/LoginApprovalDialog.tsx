import { useEffect, useState } from 'react';
import { useSession } from '../session';

interface Req {
  requestId: string;
  deviceLabel: string;
  expiresAt: number;
}

/** Shows `login.request`s from other devices, one at a time, oldest first. */
export function LoginApprovalDialog() {
  const { socket, subscribe } = useSession();
  const [queue, setQueue] = useState<Req[]>([]);

  useEffect(
    () =>
      subscribe((m) => {
        if (m.t !== 'login.request') return;
        setQueue((q) =>
          q.some((r) => r.requestId === m.requestId)
            ? q
            : [...q, { requestId: m.requestId, deviceLabel: m.deviceLabel, expiresAt: m.expiresAt }],
        );
      }),
    [subscribe],
  );

  const current = queue[0];
  const currentId = current?.requestId;
  const currentExpiry = current?.expiresAt;

  // Close itself at expiry.
  useEffect(() => {
    if (currentId === undefined || currentExpiry === undefined) return;
    const t = setTimeout(
      () => setQueue((q) => q.filter((r) => r.requestId !== currentId)),
      Math.max(0, currentExpiry - Date.now()),
    );
    return () => clearTimeout(t);
  }, [currentId, currentExpiry]);

  if (!current) return null;

  function decide(approve: boolean) {
    socket.send({ t: 'login.decide', requestId: current!.requestId, approve });
    setQueue((q) => q.filter((r) => r.requestId !== current!.requestId));
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="login-approval-text"
        className="w-full max-w-sm rounded-lg bg-white p-5 shadow-lg"
      >
        <p id="login-approval-text" className="mb-4">
          มีเครื่องขอเข้า: {current.deviceLabel} — อนุญาตไหม
        </p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => decide(true)}
            className="flex-1 rounded-md bg-black px-4 py-2 text-white"
          >
            อนุญาต
          </button>
          <button
            type="button"
            onClick={() => decide(false)}
            className="flex-1 rounded-md border border-neutral-300 px-4 py-2"
          >
            ปฏิเสธ
          </button>
        </div>
      </div>
    </div>
  );
}
