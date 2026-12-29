import { Component, type ReactNode } from 'react';

interface Props {
  shows: readonly unknown[];
  run(): void;
  /** Nobody sees the rows: they are drawn again only for a change of `shows`, not for a key in the search over them. */
  hidden: boolean;
  children: ReactNode;
}

const changed = (a: readonly unknown[], b: readonly unknown[]) => a !== b && (a.length !== b.length || a.some((it, i) => it !== b[i]));

/**
 * Runs `run` when something of `shows` is another thing than it was, just before React changes the page for
 * it: the last moment at which the rows can be measured where the reader has them. No hook runs that early.
 */
export class BeforeChange extends Component<Props> {
  shouldComponentUpdate(next: Props): boolean {
    return !next.hidden || changed(next.shows, this.props.shows);
  }

  getSnapshotBeforeUpdate({ shows: had }: Props): null {
    if (changed(this.props.shows, had)) this.props.run();
    return null;
  }

  /** React wants one beside `getSnapshotBeforeUpdate`; the room's own layout effect does the work after. */
  componentDidUpdate(): void {}

  render(): ReactNode {
    return this.props.children;
  }
}
