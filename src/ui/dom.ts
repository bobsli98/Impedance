type Child = Node | string | null | undefined | false;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | boolean | EventListener | undefined> = {},
  children: Child[] = [],
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') e.className = String(v);
    else if (k === 'html') e.innerHTML = String(v);
    else if (v === true) e.setAttribute(k, '');
    else e.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}

export function icon(name: string): SVGSVGElement {
  const paths: Record<string, string> = {
    share: 'M18 8a3 3 0 1 0-2.83-4H15a3 3 0 0 0 .1.76L8.9 8.07a3 3 0 1 0 0 3.86l6.2 3.31A3 3 0 1 0 16 13.4l-6.2-3.32a3 3 0 0 0 0-.16l6.2-3.32A3 3 0 0 0 18 8Z',
    download: 'M12 3v12m0 0-4-4m4 4 4-4M5 21h14',
    fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
    undo: 'M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3',
    redo: 'm15 14 5-5-5-5M20 9H9a5 5 0 0 0 0 10h3',
    lock: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z',
    unlock: 'M7 11V8a5 5 0 0 1 9.9-1M5 11h14v10H5z',
    play: 'M7 4v16l13-8z',
    zap: 'M13 2 4 14h7l-1 8 9-12h-7z',
    check: 'M5 12.5l4.5 4.5L19 7.5',
    lens: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Zm4.6-1.9L20 20',
    stop: 'M6 6h12v12H6z',
    target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-5a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0-3.5a.5.5 0 1 0 0-1 .5.5 0 0 0 0 1Z',
    image: 'M4 5h16v14H4zM4 15l4-4 5 5 3-3 4 4',
    copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
    info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-11v6m0-9h.01',
    upload: 'M12 21V9m0 0-4 4m4-4 4 4M5 3h14',
    sliders: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
    reset: 'M4 4v6h6M20 20v-6h-6M5.5 15a7 7 0 0 0 12.6 2M18.5 9A7 7 0 0 0 5.9 7',
  };
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', paths[name] ?? '');
  svg.append(p);
  return svg;
}

export function segmented<T extends string>(
  options: { value: T; label: string; title?: string; cls?: string }[],
  get: () => T,
  set: (v: T) => void,
  cls = '',
): { root: HTMLElement; sync: () => void } {
  const root = el('div', { class: 'seg ' + cls, role: 'tablist' });
  const btns = options.map((o) => {
    const b = el('button', { type: 'button', title: o.title, class: o.cls, onclick: () => set(o.value) }, [o.label]);
    root.append(b);
    return b;
  });
  const sync = () => options.forEach((o, i) => btns[i].classList.toggle('on', o.value === get()));
  sync();
  return { root, sync };
}

export function toggle(label: string, get: () => boolean, set: (v: boolean) => void, title?: string): { root: HTMLElement; sync: () => void } {
  const input = el('input', { type: 'checkbox' }) as HTMLInputElement;
  input.addEventListener('change', () => set(input.checked));
  const root = el('label', { class: 'switch', title }, [input, el('span', { class: 'track' }, [el('span', { class: 'thumb' })]), el('span', { class: 'switch-label' }, [label])]);
  const sync = () => (input.checked = get());
  sync();
  return { root, sync };
}

/** A short message; with `action` it carries a button (e.g. undo) and stays a little longer. */
export function toast(msg: string, kind: 'ok' | 'err' = 'ok', ms = 2600, action?: { label: string; run: () => void }): void {
  let host = document.querySelector('.toasts');
  if (!host) {
    host = el('div', { class: 'toasts' });
    document.body.append(host);
  }
  const t = el('div', { class: 'toast ' + kind }, [msg]);
  if (action) {
    t.append(
      el('button', {
        type: 'button',
        class: 'toast-act',
        onclick: () => {
          t.remove();
          action.run();
        },
      }, [action.label]),
    );
  }
  host.append(t);
  // at most three at a time: an older undo button would undo the newest step anyway
  while (host.children.length > 3) host.firstElementChild?.remove();
  setTimeout(() => t.classList.add('out'), ms);
  setTimeout(() => t.remove(), ms + 500);
}

export function download(name: string, data: string | Blob, mime = 'text/plain'): void {
  const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data;
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}
