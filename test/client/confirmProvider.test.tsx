import { act, StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { ConfirmProvider, useConfirm, type ConfirmAnswer } from '@/client/ui/confirm';

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  g.IS_REACT_ACT_ENVIRONMENT = false;
});

/** Asks once as it mounts, as the /add/ prompt does when the signed-in shell opens. */
function AsksOnMount({ onAnswer }: { onAnswer(a: ConfirmAnswer): void }) {
  const confirm = useConfirm();
  useEffect(() => {
    void confirm({ title: 'ส่งคำขอ?', confirmLabel: 'ส่ง', cancelLabel: 'ยกเลิก' }).then(onAnswer);
  }, [confirm, onAnswer]);
  return null;
}

it('a question asked as the provider mounts survives StrictMode, and is answered null only when the page really leaves', async () => {
  const onAnswer = vi.fn();
  const root = createRoot(document.createElement('div'));
  await act(async () =>
    root.render(
      <StrictMode>
        <ConfirmProvider>
          <AsksOnMount onAnswer={onAnswer} />
        </ConfirmProvider>
      </StrictMode>,
    ),
  );
  await act(async () => {
    await Promise.resolve();
  });
  expect(onAnswer).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  await act(async () => {
    await Promise.resolve();
  });
  expect(onAnswer).toHaveBeenCalled();
  expect(onAnswer.mock.calls.every(([a]) => a === null)).toBe(true);
});
