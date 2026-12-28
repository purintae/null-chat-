import { pieces, type Piece } from '../lib/search';

/**
 * A found word: bold, on a thin fill of the text's own colour. The text keeps the colour of the words around it,
 * whatever they lie on. Thai tone marks and vowels stick out of the letters' box, which the fill covers, by about
 * 0.35 em above and 0.16 em below: the padding takes them in (it moves no line), and where lines stand too close for
 * that, what is left outside is still in a colour that shows there.
 */
export const MARK = 'rounded-[3px] bg-current/20 pt-[0.34em] pb-[0.16em] font-bold text-inherit';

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
