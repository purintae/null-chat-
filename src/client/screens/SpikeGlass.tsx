// TEMPORARY (spec 11.3): glass scroll spike for checking the kit on a real iPhone.
// Removed together with SpikeGlass.css and the /__spike/glass route in Task 15.
import { ArrowUp, ChevronLeft } from 'lucide-react';
import { useEffect, useState } from 'react';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import './SpikeGlass.css';

const PHRASES = [
  'ถึงแล้วนะ',
  'okay เดี๋ยวโทรกลับ',
  'ขอบคุณมากเลย ไว้เจอกันพรุ่งนี้',
  'meeting เลื่อนเป็นบ่ายสามแล้วนะ อย่าลืมเอา laptop ไปด้วย',
  'วันนี้ฝนตกหนักมาก รถติดสุด ๆ เลย คงถึงช้าประมาณครึ่งชั่วโมง ไม่ต้องรอนะ เริ่มก่อนได้เลย',
  'Did you see the design draft? ตรงหัวห้องมีแถบไล่สีบาง ๆ ใต้ปุ่มกลับ ลองเลื่อนดูว่าตัวหนังสือยังอ่านออกไหม',
  'โอเค',
  'lunch ที่เดิมไหม?',
  'เมื่อคืนดูหนังเรื่องใหม่มา สนุกมากกก แต่จบแบบค้าง ๆ นิดนึง เดี๋ยวเล่าให้ฟังตอนเจอกัน อย่า spoil ตัวเองล่ะ',
  'ส่งไฟล์ให้แล้วนะ check email ด้วย',
];

const MESSAGES = Array.from({ length: 80 }, (_, i) => ({
  id: i,
  side: i % 3 === 1 ? ('mine' as const) : i % 5 === 0 ? ('mine' as const) : ('peer' as const),
  text: `${i + 1}. ${PHRASES[(i * 7) % PHRASES.length]}`,
}));

const isStandalone = () =>
  (navigator as Navigator & { standalone?: boolean }).standalone === true ||
  matchMedia('(display-mode: standalone)').matches;

export function SpikeGlass() {
  const [popstates, setPopstates] = useState(0);

  useEffect(() => {
    // One extra entry so an iOS edge-swipe back has something to pop.
    history.pushState(null, '', '/__spike/glass/room');
    const onPop = () => setPopstates((n) => n + 1);
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  return (
    <div className="spike">
      <div className="spike-list">
        {MESSAGES.map((m) => (
          <p key={m.id} className="spike-msg" data-side={m.side}>
            {m.text}
          </p>
        ))}
      </div>

      <header className="spike-header">
        <GlassButton size="lg" className="w-12 !px-0" aria-label="กลับ" icon={<ChevronLeft />} onClick={() => history.back()} />
        <h1 className="spike-title">Mint Chanida</h1>
      </header>

      <footer className="spike-composer">
        <textarea className="spike-field" rows={1} placeholder="พิมพ์ข้อความ" aria-label="ข้อความ" />
        <GlassButton material="tinted" size="lg" className="spike-send w-12 !px-0" aria-label="ส่ง" icon={<ArrowUp />} />
      </footer>

      <p className="spike-diag">
        popstate: {popstates}
        <br />
        standalone: {isStandalone() ? 'yes' : 'no'}
      </p>
    </div>
  );
}
