import { pieces, type Piece } from '../lib/search';

/**
 * A found word: bold, on a thin fill of the text's own colour. The text keeps the colour of the words around it,
 * whatever they lie on. Thai tone marks and vowels stick out of the letters' box, which the fill covers, by about
 * 0.35 em above and 0.16 em below. The padding takes in most of that (it moves no line), but no more than the
 * closest lines leave free, those of a card's title: 5 px of 20 at 15 px in Safari. Two fills that overlap are one
 * twice as strong, on which the text is hard to read; the tip of a tone mark over the fill is in a colour that
 * shows there. Not by `lh`: Safari gives one place the padding that it worked out for another.
 */
export const MARK = 'rounded-[3px] bg-current/20 pt-[0.22em] pb-[0.11em] font-bold text-inherit';

/** `text` with the found words marked. */
export function Marked({ text, words }: { text: string; words: string[] }) {
  return <Pieces pieces={pieces(text, words)} />;
}

/**
 * A file's name or a link's title in a bubble: two lines at most, but all of it while it holds a found word, which
 * may be further on than that.
 */
export function MarkedName({ text, words, dir, className }: { text: string; words: string[] | undefined; dir?: 'auto'; className: string }) {
  const all = words && pieces(text, words);
  const found = all?.some((p) => p.hit);
  return (
    <span dir={dir} className={`${found ? '' : 'line-clamp-2 '}${className}`}>
      {found ? <Pieces pieces={all!} /> : text}
    </span>
  );
}

/** Text that is cut at the found words already (a result row's). */
export function Pieces({ pieces: all }: { pieces: Piece[] }) {
  return all.map((p, i) =>
    p.hit ? (
      <mark key={i} className={MARK}>
        {p.text}
      </mark>
    ) : (
      p.text
    ),
  );
}
