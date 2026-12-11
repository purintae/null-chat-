// TEMPORARY: preview of the shared UI (src/client/ui) at /__spike/ui, every component and state,
// light and dark. Removed together with the route in App.tsx in Task 15.
import { ArrowUp, Ban, Bell, BellOff, ChevronRight, KeyRound, LogOut, MessageCircle, Plus, Share, Smartphone, WifiOff } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { Tab } from '@/client/nav/routes';
import { Avatar } from '@/client/ui/Avatar';
import { Banner } from '@/client/ui/Banner';
import { Button, type ButtonKind, type ButtonSize } from '@/client/ui/Button';
import { ConfirmProvider, useConfirm, type ConfirmOptions } from '@/client/ui/confirm';
import { EmptyState } from '@/client/ui/EmptyState';
import { ListRow } from '@/client/ui/ListRow';
import { Switch } from '@/client/ui/Switch';
import { TabBar } from '@/client/ui/TabBar';
import { TextField } from '@/client/ui/TextField';
import { AppToaster, toast } from '@/client/ui/toast';
import { BarButton, ChromeContext, LargeTitleBar, NavBar, useBarChrome, type Chrome } from '@/client/ui/TopBar';

export function SpikeUi() {
  return (
    <ConfirmProvider>
      <main className="mx-auto flex max-w-[1180px] flex-col gap-12 px-4 pt-8 pb-24 text-ink">
        <header>
          <h1 className="text-title-lg font-bold">UI preview</h1>
          <p className="text-secondary text-sub">ชั่วคราว (Task 5) · ทุก component และสถานะ · สลับ light / dark ตามเครื่อง</p>
        </header>
        <Bars />
        <Buttons />
        <Avatars />
        <Rows />
        <Fields />
        <Switches />
        <Banners />
        <Empties />
        <Confirms />
        <Toasts />
      </main>
      <AppToaster />
    </ConfirmProvider>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-title font-bold">{title}</h2>
      {children}
    </section>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-caption text-sub">{children}</p>;
}

/* ---------------------------------------------------------------- bars */

const PHRASES = [
  'พรุ่งนี้เจอกันที่ร้านเดิมนะ แล้วอย่าลืมเอาไฟล์ deck มาด้วย',
  'ส่งลิงก์ Figma ให้แล้วนะ ลองดูหน้าเพิ่มเพื่อน',
  'โอเค',
  'meeting เลื่อนเป็นบ่ายสามแล้วนะ อย่าลืมเอา laptop ไปด้วย',
  'วันนี้ฝนตกหนักมาก รถติดสุด ๆ คงถึงช้าประมาณครึ่งชั่วโมง ไม่ต้องรอนะ เริ่มก่อนได้เลย',
  'lunch ที่เดิมไหม?',
  'ตรงหัวห้องลองเลื่อนดูว่าขอบจางเนียนไหม มีเส้นหรือเปล่า',
];
const NAMES = ['Mint Chanida', 'Pim Narin', 'Ton Kittipong', 'Ploy Sirin', 'Nok Wanida', 'Beam Arthit', 'Fah Kanya', 'Gun Pakorn', 'Jane Suda', 'Ohm Tawan', 'Kate Nicha', 'Bank Somchai'];

function Bars() {
  return (
    <Section title="แถบบนและแถบแท็บ: floating (ผ่าน) กับ opaque (ไม่ผ่าน)">
      <Note>
        สองเฟรมแรกคือ CHROME = floating (ค่าที่ใช้อยู่): ขอบเลื่อนแบบ iOS 26 เป็นชั้นเดียว เบลอบนสี bg/80 แล้วจางด้วย mask แบบ ease 28 px ไม่มีเส้น
        สองเฟรมหลังคือ opaque: แผ่น bg ทึบ มีเส้น line ปุ่มเป็น tinted · เลื่อนรายการในเฟรมเพื่อดูของที่ลอดใต้แถบ · แท็บ: ลูกศรซ้ายขวา Home End
      </Note>
      <div className="flex flex-wrap gap-6">
        <Phone chrome="floating" screen="root" />
        <Phone chrome="floating" screen="room" />
        <Phone chrome="opaque" screen="root" />
        <Phone chrome="opaque" screen="room" />
      </div>
    </Section>
  );
}

function Phone({ chrome, screen }: { chrome: Chrome; screen: 'root' | 'room' }) {
  const [tab, setTab] = useState<Tab>('chats');
  return (
    <ChromeContext.Provider value={chrome}>
      <figure className="flex flex-col gap-2">
        <div data-phone={`${chrome}-${screen}`} className="relative h-[640px] w-[360px] shrink-0 overflow-hidden rounded-[36px] border border-line bg-bg">
          <div data-scroll="" className={`absolute inset-0 overflow-y-auto overscroll-contain ${screen === 'root' ? 'pt-[76px] pb-[72px]' : 'px-4 pt-[72px] pb-[76px]'}`}>
            {screen === 'root' ? <ChatList /> : <Bubbles />}
          </div>
          <div className="absolute inset-x-0 top-0 z-10">
            {screen === 'root' ? (
              <LargeTitleBar title="แชท" action={<BarButton icon={Plus} label="แชทใหม่" onClick={() => toast('แชทใหม่')} />} />
            ) : (
              <NavBar onBack={() => toast('กลับ')} title="Mint Chanida" subtitle="ออนไลน์" onTitleTap={() => toast('เปิดหน้าของเพื่อน')} muted />
            )}
          </div>
          <div className="absolute inset-x-0 bottom-0 z-10">{screen === 'root' ? <TabBar tab={tab} onChange={setTab} badges={{ friends: 0, chats: 5, activity: 100 }} /> : <MockComposer />}</div>
        </div>
        <figcaption className="text-caption text-sub">
          {chrome} · {screen === 'root' ? 'หน้าแรกของแท็บ (badge 0 / 5 / 100)' : 'ห้องแชท (ชื่อแตะได้ + ปิดแจ้งเตือน)'}
        </figcaption>
      </figure>
    </ChromeContext.Provider>
  );
}

function ChatList() {
  return (
    <ul>
      {NAMES.map((name, i) => (
        <li key={name}>
          <ListRow
            leading={<Avatar name={name} size={48} online={i % 3 === 0} />}
            title={name}
            subtitle={PHRASES[i % PHRASES.length]}
            trailing={i < 2 ? '13:2' + i : 'เมื่อวาน'}
            onClick={() => toast(name)}
          />
        </li>
      ))}
    </ul>
  );
}

function Bubbles() {
  return (
    <div className="flex flex-col gap-1">
      {Array.from({ length: 30 }, (_, i) => {
        const mine = i % 3 !== 0;
        return (
          <p
            key={i}
            className={`max-w-[75%] rounded-[20px] px-3.5 py-2 text-body [overflow-wrap:anywhere] whitespace-pre-wrap ${mine ? 'self-end bg-bubble-mine text-on-mine' : 'self-start bg-bubble-peer text-ink'} ${i % 4 === 0 ? 'mt-2' : ''}`}
          >
            {PHRASES[(i * 5) % PHRASES.length]}
          </p>
        );
      })}
    </div>
  );
}

/** A stand-in for Task 9's composer, to show the bottom scroll edge in a room. */
function MockComposer() {
  const bar = useBarChrome('bottom');
  return (
    <div className={`relative px-4 pt-2 pb-[calc(env(safe-area-inset-bottom)_+_8px)] ${bar.className}`}>
      {bar.backdrop}
      <div className="relative flex items-center gap-2">
        <input aria-label="ข้อความ" placeholder="พิมพ์ข้อความ" className="h-12 min-w-0 flex-1 rounded-3xl border border-field-stroke bg-field px-4 text-body placeholder:text-placeholder" />
        <Button size="lg" iconOnly icon={ArrowUp} label="ส่ง" />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- buttons */

const KINDS: ButtonKind[] = ['primary', 'secondary', 'danger', 'ghost'];
const SIZES: ButtonSize[] = ['lg', 'md', 'sm'];

function Buttons() {
  return (
    <Section title="Button">
      <Note>tinted glass (primary / secondary / danger) กับ ghost (ปุ่มธรรมดา) · หนึ่งแถวหนึ่งขนาด ห่างกัน gap-2 · ปุ่มที่กดไม่ได้ใช้ disabled</Note>
      <div className="flex flex-col gap-3">
        {KINDS.map((kind) =>
          SIZES.map((size) => (
            <div key={kind + size} className="flex flex-wrap items-center gap-2">
              <span className="w-28 text-caption text-sub">
                {kind} · {size}
              </span>
              <Button kind={kind} size={size} label="ส่งคำขอ" />
              <Button kind={kind} size={size} icon={Share} label="แชร์ลิงก์" />
              <Button kind={kind} size={size} iconOnly icon={Plus} label="เพิ่ม" />
              <Button kind={kind} size={size} label="กดไม่ได้" disabled />
              <Button kind={kind} size={size} iconOnly icon={ArrowUp} label="ส่ง" disabled />
            </div>
          )),
        )}
        <div className="flex max-w-sm flex-col gap-2">
          <span className="text-caption text-sub">full · pending (onClick คืน Promise 1.5 วินาที)</span>
          <Button full label="เข้าใช้งาน" onClick={() => new Promise((r) => setTimeout(r, 1500))} />
        </div>
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------------- avatars */

function Avatars() {
  return (
    <Section title="Avatar">
      <div className="flex flex-wrap items-end gap-6">
        {([40, 48, 56, 96] as const).map((size) => (
          <div key={size} className="flex items-end gap-3">
            <Avatar name="mint" size={size} />
            <Avatar name="Pim Narin" size={size} online />
          </div>
        ))}
        <Avatar name="" size={48} />
      </div>
      <Note>40 / 48 / 56 / 96 · ตัวที่สองของแต่ละขนาดออนไลน์ (มี label "ออนไลน์" สำหรับ screen reader) · ชื่อว่างเป็น ?</Note>
    </Section>
  );
}

/* ---------------------------------------------------------------- rows */

function Rows() {
  const [muted, setMuted] = useState(false);
  return (
    <Section title="ListRow">
      <div className="grid gap-6 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <h3 className="text-caption font-bold text-sub">บัญชีและความปลอดภัย</h3>
          <div className="divide-y divide-line overflow-hidden rounded-2xl bg-surface">
            <ListRow leading={<KeyRound aria-hidden />} title="รหัสผ่าน" trailing={<>ยังไม่ได้ตั้ง<ChevronRight aria-hidden /></>} onClick={() => toast('รหัสผ่าน')} />
            <ListRow leading={<Smartphone aria-hidden />} title="อุปกรณ์" trailing={<>3 เครื่อง<ChevronRight aria-hidden /></>} onClick={() => toast('อุปกรณ์')} />
            <ListRow leading={<BellOff aria-hidden />} title="ปิดแจ้งเตือนห้องนี้" trailing={<Switch checked={muted} onChange={setMuted} label="ปิดแจ้งเตือนห้องนี้" />} />
            <ListRow leading={<Ban aria-hidden />} title="บล็อก" danger onClick={() => toast('บล็อก')} />
          </div>
          <div className="overflow-hidden rounded-2xl bg-surface">
            <ListRow leading={<LogOut aria-hidden />} title="ออกจากระบบ" danger onClick={() => toast('ออกจากระบบ')} />
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <h3 className="text-caption font-bold text-sub">เพื่อน 3 คน</h3>
          <div>
            <ListRow leading={<Avatar name="Mint Chanida" size={48} online />} title="Mint Chanida" subtitle="mint-k3x9pq" onClick={() => toast('Mint')} />
            <ListRow leading={<Avatar name="Ton Kittipong" size={48} />} title="Ton Kittipong" subtitle="ton-p2v8wd · รอตอบ" />
            <ListRow leading={<Avatar name="บัญชีที่ถูกลบ" size={48} />} title="บัญชีที่ถูกลบ" subtitle="แตะไม่ได้ (ไม่มี onClick)" />
          </div>
        </div>
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------------- fields */

function Fields() {
  const [a, setA] = useState('');
  const [b, setB] = useState('mint k3x9pq');
  const [c, setC] = useState('');
  return (
    <Section title="TextField">
      <div className="grid max-w-3xl gap-6 md:grid-cols-2">
        <TextField id="f-name" label="ชื่อโปรไฟล์" value={a} onChange={setA} placeholder="เช่น Jean" hint="ใช้ตัวอักษรภาษาอังกฤษ เพื่อนจะเห็นชื่อนี้" />
        <TextField id="f-user" label="username หรือลิงก์ของเพื่อน" value={b} onChange={setB} error="username ต้องไม่มีช่องว่าง" />
        <TextField id="f-off" label="ปิดไว้" value="แก้ไม่ได้" onChange={() => {}} disabled />
        <TextField
          id="f-add"
          label="เพิ่มด้วย username"
          value={c}
          onChange={setC}
          placeholder="username หรือลิงก์ของเพื่อน"
          action={<Button size="lg" label="ส่งคำขอ" disabled={c.trim() === ''} onClick={() => toast(`ส่งคำขอถึง ${c} แล้ว`)} />}
        />
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------------- switches */

function Switches() {
  const [on, setOn] = useState(true);
  const [off, setOff] = useState(false);
  return (
    <Section title="Switch">
      <div className="flex flex-wrap items-center gap-6">
        {[
          ['ปิด', <Switch key="a" checked={off} onChange={setOff} label="ตัวอย่างปิด" />],
          ['เปิด', <Switch key="b" checked={on} onChange={setOn} label="ตัวอย่างเปิด" />],
          ['ปิด · disabled', <Switch key="c" checked={false} onChange={() => {}} label="ปิดและกดไม่ได้" disabled />],
          ['เปิด · disabled', <Switch key="d" checked onChange={() => {}} label="เปิดและกดไม่ได้" disabled />],
        ].map(([text, control]) => (
          <span key={text as string} className="flex items-center gap-2 text-secondary">
            {control}
            {text}
          </span>
        ))}
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------------- banners */

function Banners() {
  return (
    <Section title="Banner">
      <div className="flex max-w-md flex-col gap-3">
        <Banner icon={WifiOff}>ออฟไลน์อยู่ อ่านข้อความเดิมได้ ส่งได้เมื่อกลับมาออนไลน์</Banner>
        <Banner action={<Button size="sm" label="ลองใหม่" onClick={() => toast('กำลังเชื่อมต่อ…')} />}>เชื่อมต่อกับเซิร์ฟเวอร์ไม่ได้ ข้อความใหม่อาจยังไม่ขึ้น</Banner>
        <Banner action={<Button size="sm" label="ตั้งเลย" />}>
          <p className="font-bold">ยังไม่ได้ตั้งรหัสผ่าน</p>
          <p className="text-caption text-sub">ตั้งไว้ เผื่อเครื่องหายจะได้กลับเข้ามาได้</p>
        </Banner>
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------------- empty states */

function Empties() {
  return (
    <Section title="EmptyState">
      <div className="grid gap-6 md:grid-cols-2">
        <div className="rounded-2xl border border-line">
          <EmptyState
            icon={MessageCircle}
            title="ยังไม่มีแชท"
            body="ส่งลิงก์ของคุณให้เพื่อน หรือเพิ่มเพื่อนด้วย username"
            actions={
              <>
                <Button icon={Share} label="แชร์ลิงก์ของฉัน" />
                <Button kind="secondary" label="เพิ่มด้วย username" />
              </>
            }
          />
        </div>
        <div className="rounded-2xl border border-line">
          <EmptyState icon={Bell} title="ยังไม่มีการแจ้งเตือน" body="คำขอเป็นเพื่อนและการเข้าบัญชีจากเครื่องใหม่จะขึ้นที่นี่" />
        </div>
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------------- confirm */

function Countdown({ until }: { until: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  return <>ถ้าไม่ใช่คุณ ให้กดปฏิเสธ คำขอนี้หมดอายุใน 0:{String(left).padStart(2, '0')}</>;
}

function Confirms() {
  const confirm = useConfirm();
  const [log, setLog] = useState<string[]>([]);
  const ask = async (name: string, options: ConfirmOptions) => {
    const answer = await confirm(options);
    setLog((l) => [`${name} → ${String(answer)}`, ...l].slice(0, 6));
  };
  const combos = (['none', 'confirm', 'cancel'] as const).flatMap((destructive) => (['cancel', 'confirm'] as const).map((focus) => ({ destructive, focus })));
  return (
    <Section title="useConfirm (GlassDialog alert)">
      <Note>confirm = true · cancel = false · Escape = null · focus กลับไปที่ปุ่มที่เปิด · ถามพร้อมกันได้ทีละข้อ (เข้าคิว) · signal ยกเลิก = null</Note>
      <div className="flex flex-wrap gap-2">
        {combos.map(({ destructive, focus }) => (
          <Button
            key={destructive + focus}
            kind="secondary"
            size="md"
            label={`destructive ${destructive} · focus ${focus}`}
            onClick={() =>
              ask(`${destructive}/${focus}`, {
                title: destructive === 'cancel' ? 'ยังไม่ได้บันทึก ออกเลยไหม?' : 'บล็อก Mint Chanida?',
                body: destructive === 'cancel' ? 'สิ่งที่พิมพ์ไว้จะหายไป' : 'Mint จะส่งข้อความหรือคำขอเป็นเพื่อนถึงคุณไม่ได้',
                confirmLabel: destructive === 'cancel' ? 'แก้ต่อ' : 'บล็อก',
                cancelLabel: destructive === 'cancel' ? 'ไม่บันทึก' : 'ยกเลิก',
                destructive: destructive === 'none' ? undefined : destructive,
                focus,
              })
            }
          />
        ))}
        <Button
          kind="secondary"
          size="md"
          label="นับถอยหลัง 8 วิ แล้วปิดเอง"
          onClick={() => {
            const until = Date.now() + 8000;
            const controller = new AbortController();
            setTimeout(() => controller.abort(), 8000);
            void ask('countdown', {
              title: 'Mac · Chrome ขอเข้าบัญชีของคุณ',
              body: <Countdown until={until} />,
              confirmLabel: 'อนุญาต',
              cancelLabel: 'ปฏิเสธ',
              focus: 'cancel',
              signal: controller.signal,
            });
          }}
        />
        <Button
          kind="secondary"
          size="md"
          label="ถามสองข้อพร้อมกัน (คิว)"
          onClick={() => {
            void ask('คิว 1', { title: 'ข้อแรก: ลบเพื่อน Pim?', confirmLabel: 'ลบ', cancelLabel: 'ยกเลิก', destructive: 'confirm' });
            void ask('คิว 2', { title: 'ข้อสอง: ออกจากระบบ?', confirmLabel: 'ออกจากระบบ', cancelLabel: 'ยกเลิก', destructive: 'confirm' });
          }}
        />
      </div>
      <output aria-live="polite" className="flex flex-col text-secondary">
        {log.length === 0 ? <span className="text-sub">ยังไม่มีคำตอบ</span> : log.map((line, i) => <span key={i}>{line}</span>)}
      </output>
    </Section>
  );
}

/* ---------------------------------------------------------------- toast */

function Toasts() {
  return (
    <Section title="Toast (GlassToaster บนกลาง)">
      <div className="flex flex-wrap gap-2">
        <Button kind="secondary" size="md" label="คัดลอกแล้ว" onClick={() => toast('คัดลอกแล้ว')} />
        <Button kind="secondary" size="md" label="มีคำอธิบาย" onClick={() => toast('Mint Chanida', { description: 'พรุ่งนี้เจอกันที่ร้านเดิมนะ' })} />
        <Button
          kind="secondary"
          size="md"
          label="มีปุ่มลองใหม่"
          onClick={() => toast('โหลดข้อความเก่าไม่สำเร็จ', { action: { label: 'ลองใหม่', onAction: () => void toast('กำลังโหลด…') } })}
        />
        <Button kind="secondary" size="md" label="สำเร็จ" onClick={() => toast.success('ส่งคำขอแล้ว')} />
      </div>
    </Section>
  );
}
