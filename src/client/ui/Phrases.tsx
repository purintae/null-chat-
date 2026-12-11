import { Fragment } from 'react';

/**
 * Thai copy that wraps between its space-separated phrases (the browser would also break inside a
 * phrase, leaving a lone word such as "เครื่อง" on the last line). Each phrase is an inline block, so
 * a line ends at a space where it can; a phrase wider than the line still wraps inside itself, so
 * nothing overflows on a narrow screen (unlike `nowrap`).
 */
export function Phrases({ text }: { text: string }) {
  return text.split(' ').map((phrase, i) => (
    <Fragment key={i}>
      {i > 0 && ' '}
      <span className="inline-block">{phrase}</span>
    </Fragment>
  ));
}
