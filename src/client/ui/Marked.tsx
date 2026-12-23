import { pieces } from '../lib/search';

/** A found word's fill and text, by what it lies on: the page, a peer's bubble or one of mine. */
export const MARK_TONE = {
  page: 'bg-chip text-ink',
  peer: 'bg-ink text-bg',
  mine: 'bg-on-mine text-bubble-mine',
};

/** `text` with the found words marked, bold as well as filled so colour is not the only sign. */
export function Marked({ text, words, on }: { text: string; words: string[]; on: keyof typeof MARK_TONE }) {
  return pieces(text, words).map((p, i) =>
    p.hit ? (
      <mark key={i} className={`rounded-[3px] font-bold ${MARK_TONE[on]}`}>
        {p.text}
      </mark>
    ) : (
      p.text
    ),
  );
}
