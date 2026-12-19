import { GlassScope } from '../ui/GlassScope';
import { lazy, Suspense, useState } from 'react';
import type { Message } from '@/shared/protocol';

const ForwardDialog = lazy(() => import('./ForwardDialog'));

export function useForward(afterClose?: () => void) {
  const [source, setSource] = useState<{ message: Message; attachmentId?: string } | null>(null);
  return {
    open: (message: Message, attachmentId?: string) => setSource({ message, attachmentId }),
    active: !!source,
    dialog: source && (
      <Suspense fallback={null}>
        <GlassScope>
          <ForwardDialog
            {...source}
            onClose={() => {
              setSource(null);
              afterClose?.();
            }}
          />
        </GlassScope>
      </Suspense>
    ),
  };
}
