import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { BLUR_STEPS, scrollEdge, useBarChrome } from '@/client/ui/TopBar';

function Opaque() {
  const bar = useBarChrome('bottom', 'opaque');
  return <div data-chrome={bar.chrome} className={bar.className}>{bar.backdrop}</div>;
}

function Default() {
  const bar = useBarChrome('bottom');
  return <div data-chrome={bar.chrome} className={bar.className}>{bar.backdrop}</div>;
}

function parse(edge: 'top' | 'bottom') {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<>{scrollEdge(edge, 'floating')}</>);
  return host;
}

it('floating renders one scroll edge: 5 masked blur layers with rising radii and a tint', () => {
  for (const edge of ['top', 'bottom'] as const) {
    const host = parse(edge);
    const wrappers = host.querySelectorAll(`[data-scroll-edge="${edge}"]`);
    expect(wrappers).toHaveLength(1);
    const wrapper = wrappers[0] as HTMLElement;
    expect(wrapper.getAttribute('aria-hidden')).toBe('true');
    expect(wrapper.className).toContain('pointer-events-none');
    const layers = [...wrapper.querySelectorAll<HTMLElement>('[data-blur]')];
    expect(layers.map((l) => Number(l.dataset.blur))).toEqual([...BLUR_STEPS]);
    expect(BLUR_STEPS).toEqual([1, 2, 4, 8, 16]);
    for (const l of layers) {
      expect(l.getAttribute('style')).toMatch(/backdrop-filter:\s*blur\(/);
      expect(l.getAttribute('style')).toMatch(/mask-image:\s*linear-gradient\(to (bottom|top)/);
    }
    const tint = wrapper.querySelectorAll<HTMLElement>('[data-tint]');
    expect(tint).toHaveLength(1);
    expect(tint[0]!.getAttribute('style')).toMatch(/linear-gradient\(.*var\(--color-bg\)/);
    expect(wrapper.children).toHaveLength(6);
  }
});

it('opaque renders no backdrop', () => {
  expect(scrollEdge('top', 'opaque')).toBeNull();
  expect(scrollEdge('bottom', 'opaque')).toBeNull();
});

it('useBarChrome: the bottom override makes one bar opaque, the default stays floating', () => {
  const opaque = document.createElement('div');
  opaque.innerHTML = renderToStaticMarkup(<Opaque />);
  const opaqueBar = opaque.firstElementChild as HTMLElement;
  expect(opaqueBar.dataset.chrome).toBe('opaque');
  expect(opaqueBar.className).toBe('bg-bg border-t border-line');
  expect(opaqueBar.querySelector('[data-scroll-edge]')).toBeNull();

  const floating = document.createElement('div');
  floating.innerHTML = renderToStaticMarkup(<Default />);
  const floatingBar = floating.firstElementChild as HTMLElement;
  expect(floatingBar.dataset.chrome).toBe('floating');
  expect(floatingBar.querySelector('[data-scroll-edge="bottom"]')).not.toBeNull();
});
