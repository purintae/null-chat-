import { Ellipsis, Share, Smartphone, SquarePlus, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { installSteps, SAFARI_NOTE, type InstallReader, type StepIcon } from '../lib/onboarding';
import { currentPlatform } from '../lib/platform';
import { AuthScreen } from '../ui/AuthScreen';
import { Button } from '../ui/Button';
import { Phrases } from '../ui/Phrases';
import { NavBar } from '../ui/TopBar';

const ICON: Record<StepIcon, LucideIcon> = { share: Share, ellipsis: Ellipsis, add: SquarePlus, phone: Smartphone };

/**
 * The install guide (spec 6.1 step 1, 14; Figma D1): why install, three steps, and the warning about
 * deleting the icon. As iPhone Safari's first screen (the gate) it has no bar and ends with
 * "ใช้ใน Safari ต่อ" (`onSkip`); opened from somewhere (`onBack`) it is a page with a back button.
 * Signed in (from เพิ่มเติม) it never offers to skip. In another app's browser (LINE, Facebook,
 * Instagram, Messenger) step 1 sends the person to Safari first.
 * The steps' icons stand alone (spec 10.4: no boxes around icons); the app's own icon on top is
 * the one to look for on the home screen.
 */
export function Install({ reader, onBack, onSkip }: { reader: InstallReader; onBack?(): void; onSkip?(): void }) {
  const [{ inApp }] = useState(currentPlatform);
  const steps = installSteps(inApp !== null, reader);
  return (
    <AuthScreen
      bar={onBack && <NavBar onBack={onBack} />}
      footer={
        onSkip && (
          <>
            <Button kind="secondary" full label="ใช้ใน Safari ต่อ" onClick={onSkip} />
            <p className="mt-[8px] text-center text-caption text-sub">
              <Phrases text={SAFARI_NOTE} />
            </p>
          </>
        )
      }
    >
      <img src="/icons/apple-touch-icon.png" alt="" width={72} height={72} className="size-[72px] rounded-[16px] ring-1 ring-line" />
      <h1 className="mt-[16px] text-title-lg font-bold text-ink">
        <Phrases text="ติดตั้ง Null[Chat] ไว้บนหน้าจอโฮม" />
      </h1>
      <p className="mt-[16px] text-secondary text-sub">
        <Phrases text="บน iPhone แจ้งเตือนจะมาได้ก็ต่อเมื่อติดตั้งก่อน และแชทที่สมัครใน Safari จะไม่ย้ายเข้าแอปให้เอง" />
      </p>
      <ol className="mt-[16px] flex flex-col gap-[12px] py-[8px]">
        {steps.map((step, i) => {
          const Icon = ICON[step.icon];
          return (
            <li key={step.icon} className="flex items-center gap-[12px]">
              {/* The list numbers the steps for screen readers; this is the number drawn. */}
              <span aria-hidden className="flex size-[28px] shrink-0 items-center justify-center rounded-full bg-chip text-secondary font-bold text-ink">
                {i + 1}
              </span>
              <span className="min-w-0 flex-1 text-body text-ink">
                <Phrases text={step.text} />
              </span>
              <Icon aria-hidden className="size-[22px] shrink-0 text-ink" />
            </li>
          );
        })}
      </ol>
      <div className="mt-[16px] rounded-[16px] bg-attention px-[16px] py-[14px] text-ink">
        <p className="text-secondary font-bold">
          <Phrases text="อย่าลบไอคอนแอปถ้ายังไม่ได้ตั้งรหัสผ่าน" />
        </p>
        <p className="mt-[2px] text-caption">
          <Phrases text="ข้อมูลในเครื่องจะหายไปพร้อมไอคอน" />
        </p>
      </div>
    </AuthScreen>
  );
}
