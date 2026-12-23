import { Component, type ReactNode } from 'react';

/**
 * Runs `run` when something of `shows` is another thing than it was, just before React changes the page for
 * it: the last moment at which the rows can be measured where the reader has them. No hook runs that early.
 */
export class BeforeChange extends Component<{ shows: readonly unknown[]; run(): void; children: ReactNode }> {
  getSnapshotBeforeUpdate({ shows: had }: { shows: readonly unknown[] }): null {
    const { shows, run } = this.props;
    if (shows !== had && (shows.length !== had.length || shows.some((it, i) => it !== had[i]))) run();
    return null;
  }

  /** React wants one beside `getSnapshotBeforeUpdate`; the room's own layout effect does the work after. */
  componentDidUpdate(): void {}

  render(): ReactNode {
    return this.props.children;
  }
}
