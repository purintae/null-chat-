import { FileImage, FileText, Images, Loader, Paperclip, Play, Plus, X, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type CSSProperties, type ReactNode } from 'react';
import { GlassDropdownMenu, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuSeparator, GlassDropdownMenuTrigger } from '@/components/liquid-glass/glass-dropdown-menu';
import { FILE_MAX_BYTES } from '@/shared/limits';
import { prepareForSend } from '../files/prepare';
import { toLocalAttachments } from '../files/local';
import { isHeic, prepareFile, type PreparedFile } from '../files/resize';
import { fileTypeLabel, refusalToasts, type Refused } from '../lib/media';
import { FOCUS_RING, menuTriggerProps } from '../ui/Button';
import { GLASS_MENU_CONTENT, GLASS_MENU_ITEM } from '../ui/menu';
import { toast } from '../ui/toast';

// ---- the tray: what is chosen and waiting to be sent (Figma P1.2, Jean's decision 2) ----

export interface TrayItem {
  key: string;
  file: PreparedFile;
  /** An object URL of the picture (or a video's poster); null for a file. Revoked when the item leaves. */
  previewUrl: string | null;
}

let trayKey = 0;
const previewOf = (f: PreparedFile): string | null => toLocalAttachments([f], () => '')[0]!.previewUrl;

/**
 * The files chosen for the next message. Each is prepared as it arrives (a picture shrunk, a video's poster
 * taken) while the tray shows a spinner; the send waits for it. A file over 100 MB, or empty, never gets in:
 * one toast says which (Figma P1.2). A picture the browser could not shrink goes as a file, and says so.
 */
export function useTray() {
  const [items, setItems] = useState<TrayItem[]>([]);
  const [preparing, setPreparing] = useState(0);
  const alive = useRef(true);
  const latest = useRef(items);
  useEffect(() => {
    latest.current = items;
  });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      for (const i of latest.current) if (i.previewUrl) URL.revokeObjectURL(i.previewUrl);
    };
  }, []);

  const add = useCallback(async (files: File[], asFile: boolean) => {
    setPreparing((n) => n + files.length);
    const refused: Refused[] = [];
    const resizeFailed: string[] = [];
    for (const f of files) {
      // Only a picture that will be shrunk can come out smaller: anything else is its raw size, so a
      // 100 MB+ video or file is refused before a poster is decoded for it.
      const shrinks = !asFile && f.type.startsWith('image/') && !isHeic(f);
      if (!shrinks && (f.size > FILE_MAX_BYTES || f.size === 0)) {
        setPreparing((n) => n - 1);
        refused.push({ name: f.name || null, size: f.size, reason: f.size === 0 ? 'empty' : 'too_big' });
        continue;
      }
      let prepared: { file: PreparedFile; resizeFailed: boolean };
      try {
        prepared = await prepareForSend(f, asFile);
      } catch {
        prepared = { file: prepareFile(f), resizeFailed: false };
      }
      if (alive.current) setPreparing((n) => n - 1);
      const size = prepared.file.blob.size;
      if (size > FILE_MAX_BYTES || size === 0) {
        refused.push({ name: prepared.file.name, size, reason: size === 0 ? 'empty' : 'too_big' });
        continue;
      }
      if (prepared.resizeFailed) resizeFailed.push(prepared.file.name ?? 'รูป');
      const item: TrayItem = { key: `t${++trayKey}`, file: prepared.file, previewUrl: previewOf(prepared.file) };
      if (!alive.current) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
        continue;
      }
      setItems((cur) => [...cur, item]);
    }
    if (!alive.current) return;
    for (const t of refusalToasts(refused)) toast(t.title, { id: t.id, description: t.description });
    if (resizeFailed.length > 0) {
      // A draft wording: the picture could not be made smaller here, so it goes as it is, as a file.
      toast('ย่อรูปไม่ได้ ส่งเป็นไฟล์แทน', {
        id: 'resize-failed',
        description: resizeFailed.length === 1 ? `${resizeFailed[0]} แนบเป็นไฟล์` : `${resizeFailed.length} รูปแนบเป็นไฟล์`,
      });
    }
  }, []);

  const remove = useCallback((key: string) => {
    setItems((cur) => {
      const gone = cur.find((i) => i.key === key);
      if (gone?.previewUrl) URL.revokeObjectURL(gone.previewUrl);
      return cur.filter((i) => i.key !== key);
    });
  }, []);

  /** Empties the tray once its files went to the outbox. */
  const clear = useCallback(() => {
    for (const i of latest.current) if (i.previewUrl) URL.revokeObjectURL(i.previewUrl);
    setItems([]);
  }, []);

  return { items, preparing, add, remove, clear };
}

/** "แนบ 4 รายการ", the chosen files as 64 px tiles that can be taken out again. */
export function AttachTray({ items, preparing, onRemove }: { items: TrayItem[]; preparing: number; onRemove(key: string): void }) {
  return (
    <section aria-label="ไฟล์ที่จะแนบ" className="rounded-[16px] bg-surface px-[12px] py-[10px]">
      <p aria-live="polite" className="flex items-center gap-[8px] text-caption font-bold text-ink">
        {preparing > 0 && <Loader aria-hidden className="size-[14px] shrink-0 motion-safe:animate-spin" />}
        {preparing > 0 ? 'กำลังเตรียมไฟล์…' : `แนบ ${items.length} รายการ`}
      </p>
      {items.length > 0 && (
        <ul className="-mx-[12px] mt-[8px] flex gap-[8px] overflow-x-auto px-[12px] pt-[4px] pb-[2px] [scrollbar-width:none]">
          {items.map((i) => (
            <TrayTile key={i.key} item={i} onRemove={() => onRemove(i.key)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function TrayTile({ item, onRemove }: { item: TrayItem; onRemove(): void }) {
  const { file } = item;
  const name = file.name ?? 'ไฟล์';
  return (
    <li className="relative size-[64px] shrink-0">
      {item.previewUrl ? (
        <span className="relative block size-full overflow-hidden rounded-[12px] bg-chip">
          <img src={item.previewUrl} alt={name} draggable={false} className="size-full object-cover" />
          {file.kind === 'video' && (
            <span aria-hidden className="absolute inset-0 flex items-center justify-center">
              <span className="flex size-[28px] items-center justify-center rounded-full bg-media-bg/55 text-media-ink">
                <Play className="size-[14px] fill-current" />
              </span>
            </span>
          )}
        </span>
      ) : (
        <span className="flex size-full flex-col items-center justify-center gap-[2px] overflow-hidden rounded-[12px] border border-line bg-field px-[4px]" title={name}>
          <FileText aria-hidden className="size-[22px] text-ink" />
          <span className="max-w-full truncate text-meta font-bold text-ink">{fileTypeLabel(file.name, file.mime)}</span>
          <span className="sr-only">{name}</span>
        </span>
      )}
      <button
        type="button"
        aria-label={`เอา ${name} ออก`}
        onClick={onRemove}
        // A 32 px target around a 24 px mark (spec 13).
        className={`absolute -top-[6px] -right-[6px] flex size-[32px] cursor-pointer items-center justify-center rounded-full ${FOCUS_RING}`}
      >
        <span className="flex size-[24px] items-center justify-center rounded-full bg-media-bg/65 text-media-ink">
          <X aria-hidden className="size-[14px]" />
        </span>
      </button>
    </li>
  );
}

// ---- the + button and its menu (Figma P1) ----

/** One choice: the label (and a second line) leading, its icon trailing (D8). `style` carries the kit's place in the queue. */
function Item({ label, sub, icon: Icon, onSelect, style }: { label: string; sub?: string; icon: LucideIcon; onSelect(): void; style?: CSSProperties }): ReactNode {
  return (
    <GlassDropdownMenuItem label={label} onSelect={onSelect} style={style} className={GLASS_MENU_ITEM}>
      <span className="flex flex-col">
        <span>{label}</span>
        {sub && <span className="text-caption text-sub">{sub}</span>}
      </span>
      <Icon aria-hidden />
    </GlassDropdownMenuItem>
  );
}

/**
 * The attach button and its menu: "รูปและวิดีโอ" and "ไฟล์" pick with the system's own sheet (several at a
 * time), "ส่งรูปเป็นไฟล์" picks pictures that go as they are, unshrunk (Figma P1). The kit's
 * GlassDropdownMenu: the list grows up out of the "+" as one body of glass; behaviour (focus, arrows,
 * Escape, a press outside, a second press on "+") is UI SDK's.
 */
export function AttachButton({ disabled, onPick, onMenu }: { disabled: boolean; onPick(files: File[], asFile: boolean): void; onMenu?(open: boolean): void }) {
  const media = useRef<HTMLInputElement>(null);
  const any = useRef<HTMLInputElement>(null);
  const original = useRef<HTMLInputElement>(null);

  const take = (asFile: boolean) => (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    // So choosing the same file again still fires.
    e.target.value = '';
    if (files.length > 0) onPick(files, asFile);
  };
  const hidden = { type: 'file', multiple: true, hidden: true, tabIndex: -1, 'aria-hidden': true } as const;

  return (
    <>
      <GlassDropdownMenu onOpenChange={onMenu}>
        <GlassDropdownMenuTrigger
          aria-label="แนบไฟล์"
          disabled={disabled}
          // Keep the focus (and so the phone's keyboard) in the field when the button is pressed.
          onMouseDown={(e) => e.preventDefault()}
          {...menuTriggerProps('secondary', 'lg', { capped: true })}
        >
          <Plus aria-hidden />
        </GlassDropdownMenuTrigger>
        <GlassDropdownMenuContent side="top" align="start" collisionPadding={12} aria-label="แนบไฟล์" className={`min-w-[272px] ${GLASS_MENU_CONTENT}`}>
          <Item label="รูปและวิดีโอ" icon={Images} onSelect={() => media.current?.click()} />
          <Item label="ไฟล์" icon={Paperclip} onSelect={() => any.current?.click()} />
          <GlassDropdownMenuSeparator />
          <Item label="ส่งรูปเป็นไฟล์" sub="ไม่ย่อรูป ได้ไฟล์ต้นฉบับ" icon={FileImage} onSelect={() => original.current?.click()} />
        </GlassDropdownMenuContent>
      </GlassDropdownMenu>
      <input {...hidden} ref={media} accept="image/*,video/*" onChange={take(false)} />
      {/* "ไฟล์" means a file: originals, not shrunk (R44). */}
      <input {...hidden} ref={any} onChange={take(true)} />
      <input {...hidden} ref={original} accept="image/*" onChange={take(true)} />
    </>
  );
}
