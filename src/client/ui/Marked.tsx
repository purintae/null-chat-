import { pieces, type Piece } from '../lib/search';

/** A found word's fill and text, by what it lies on: the page, a peer's bubble or one of mine. */
export const MARK_TONE = {
  page: 'bg-chip text-ink',
  peer: 'bg-ink text-bg',
  mine: 'bg-on-mine text-bubble-mine',
};

/** `text` with the found words marked, bold as well as filled so colour is not the only sign. */
export function Marked({ text, words, on }: { text: string; words: string[]; on: keyof typeof MARK_TONE }) {
  return <Pieces pieces={pieces(text, words)} on={on} />;
}

/**
 * A file's name or a link's title in a bubble: two lines at most, but all of it while it holds a found word, which
 * may be further on than that.
 */
export function MarkedName({ text, words, on, dir, className }: { text: string; words: string[] | undefined; on: keyof typeof MARK_TONE; dir?: 'auto'; className: string }) {
  const all = words && pieces(text, words);
  const found = all?.some((p) => p.hit);
  return (
    <span dir={dir} className={`${found ? '' : 'line-clamp-2 '}${className}`}>
      {found ? <Pieces pieces={all!} on={on} /> : text}
    </span>
  );
}

/** Text that is cut at the found words already (a result row's). */
export function Pieces({ pieces: all, on }: { pieces: Piece[]; on: keyof typeof MARK_TONE }) {
  return all.map((p, i) =>
    p.hit ? (
      <mark key={i} className={`rounded-[3px] font-bold ${MARK_TONE[on]}`}>
        {p.text}
      </mark>
    ) : (
      p.text
    ),
  );
}
