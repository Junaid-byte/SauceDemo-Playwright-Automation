import type { ElementInfo } from './types';

// Runs inside the browser through `locator.evaluateAll(probeElements, args)`. Playwright serializes
// the function's source, so it must stay self-contained: no imports, no references to anything
// outside its own body.
//
// It only reads the DOM. The elements it describes are kept in a page-global array (never by marking
// the DOM), so the Node side can later check that a candidate locator resolves to exactly the element
// that was chosen: `candidate.evaluate((el, i) => window.__qaLocatorHealer[i] === el, index)`.

export interface ProbeArgs {
  /** Keep the described elements in window.__qaLocatorHealer for identity checks. */
  store: boolean;
  /** Only describe elements that could plausibly be a locator target (page-wide scans). */
  filter: boolean;
  max: number;
}

export const STORE_KEY = '__qaLocatorHealer';

export function probeElements(elements: Element[], args: ProbeArgs): ElementInfo[] {
  const clean = (value: string | null | undefined, max = 200): string =>
    (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

  const textOf = (el: Element): string =>
    clean((el as HTMLElement).innerText ?? el.textContent ?? '', 300);

  const ownTextOf = (el: Element): string => {
    let text = '';
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === 3) text += ` ${node.textContent ?? ''}`;
    }
    return clean(text, 200);
  };

  const isVisible = (el: Element): boolean => {
    const html = el as HTMLElement & { checkVisibility?: (o?: object) => boolean };
    if (typeof html.checkVisibility === 'function') {
      if (!html.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true })) return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const labelOf = (el: Element): string => {
    const labelled = el.getAttribute('aria-labelledby');
    if (labelled) {
      const text = labelled
        .split(/\s+/)
        .map((id) => document.getElementById(id))
        .filter((node): node is HTMLElement => !!node)
        .map((node) => textOf(node))
        .join(' ');
      if (text) return clean(text);
    }
    const labels = (el as HTMLInputElement).labels;
    if (labels && labels.length > 0) return clean(textOf(labels[0]!));
    return '';
  };

  const roleOf = (el: Element): string => {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit.split(/\s+/)[0]!;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') ?? '').toLowerCase();
    switch (tag) {
      case 'a':
      case 'area':
        return el.hasAttribute('href') ? 'link' : '';
      case 'button':
        return 'button';
      case 'input':
        if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button';
        if (type === 'checkbox') return 'checkbox';
        if (type === 'radio') return 'radio';
        if (type === 'range') return 'slider';
        if (type === 'number') return 'spinbutton';
        if (type === 'search') return 'searchbox';
        if (['hidden', 'file', 'color', 'date', 'datetime-local', 'month', 'time', 'week', 'password'].includes(type)) {
          return '';
        }
        return el.hasAttribute('list') ? 'combobox' : 'textbox';
      case 'textarea':
        return 'textbox';
      case 'select':
        return (el as HTMLSelectElement).multiple || (el as HTMLSelectElement).size > 1
          ? 'listbox'
          : 'combobox';
      case 'option':
        return 'option';
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6':
        return 'heading';
      case 'img':
        return el.getAttribute('alt') === '' ? 'presentation' : 'img';
      case 'li':
        return 'listitem';
      case 'ul':
      case 'ol':
        return 'list';
      case 'td':
        return 'cell';
      case 'th':
        return 'columnheader';
      case 'tr':
        return 'row';
      case 'table':
        return 'table';
      case 'nav':
        return 'navigation';
      case 'dialog':
        return 'dialog';
      case 'summary':
        return 'button';
      default:
        return '';
    }
  };

  const nameOf = (el: Element, role: string, label: string): string => {
    const aria = el.getAttribute('aria-label');
    if (label && el.getAttribute('aria-labelledby')) return label;
    if (aria) return clean(aria);
    const tag = el.tagName.toLowerCase();
    if (['input', 'select', 'textarea'].includes(tag)) {
      const type = (el.getAttribute('type') ?? '').toLowerCase();
      if (['button', 'submit', 'reset'].includes(type)) {
        return clean((el as HTMLInputElement).value || el.getAttribute('title'));
      }
      return label || clean(el.getAttribute('title')) || clean(el.getAttribute('placeholder'));
    }
    if (tag === 'img') return clean(el.getAttribute('alt') || el.getAttribute('title'));
    if (role || ['a', 'button', 'summary', 'label', 'option'].includes(tag) || /^h[1-6]$/.test(tag)) {
      return textOf(el) || clean(el.getAttribute('title'));
    }
    return clean(el.getAttribute('title'));
  };

  const isInteractive = (el: Element): boolean => {
    const tag = el.tagName.toLowerCase();
    if (['a', 'button', 'input', 'select', 'textarea', 'summary', 'option', 'label'].includes(tag)) {
      return true;
    }
    return (
      el.hasAttribute('role') ||
      el.hasAttribute('tabindex') ||
      el.hasAttribute('onclick') ||
      el.hasAttribute('contenteditable') ||
      el.hasAttribute('data-testid')
    );
  };

  const containerOf = (el: Element): ElementInfo['container'] => {
    let node = el.parentElement;
    for (let depth = 0; node && depth < 7; depth += 1, node = node.parentElement) {
      if (node === document.body) break;
      const heading = node.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"]');
      if (heading && !heading.contains(el) && heading !== el) {
        return {
          tag: node.tagName.toLowerCase(),
          classes: Array.from(node.classList).slice(0, 6),
          heading: textOf(heading).slice(0, 120),
        };
      }
    }
    return undefined;
  };

  const siblingTextOf = (el: Element): string => {
    const parts: string[] = [];
    const prev = el.previousElementSibling;
    const next = el.nextElementSibling;
    if (prev) parts.push(textOf(prev).slice(0, 60));
    if (next) parts.push(textOf(next).slice(0, 60));
    return clean(parts.join(' | '), 140);
  };

  const kept: Element[] = [];
  const infos: ElementInfo[] = [];
  for (const el of elements) {
    if (infos.length >= args.max) break;
    const tag = el.tagName.toLowerCase();
    if (['script', 'style', 'noscript', 'template', 'head', 'meta', 'link', 'br', 'svg', 'path'].includes(tag)) {
      continue;
    }
    const type = (el.getAttribute('type') ?? '').toLowerCase();
    const fileInput = tag === 'input' && type === 'file';
    const visible = isVisible(el);
    const ownText = ownTextOf(el);
    if (args.filter) {
      if (!visible && !fileInput) continue;
      if (!isInteractive(el) && !ownText && !(tag === 'img' && el.getAttribute('alt'))) continue;
    }
    const role = roleOf(el);
    const label = labelOf(el);
    const input = el as HTMLInputElement;
    const disabled =
      (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true';
    const editable =
      !disabled &&
      ((tag === 'input' &&
        !['button', 'submit', 'reset', 'image', 'checkbox', 'radio', 'file', 'hidden', 'range', 'color'].includes(type) &&
        !input.readOnly) ||
        (tag === 'textarea' && !(el as HTMLTextAreaElement).readOnly) ||
        (el as HTMLElement).isContentEditable === true);
    const dataAttrs: Record<string, string> = {};
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.startsWith('data-') && attr.name !== 'data-testid') {
        dataAttrs[attr.name] = attr.value.slice(0, 100);
      }
    }
    kept.push(el);
    infos.push({
      index: kept.length - 1,
      tag,
      type,
      role,
      name: nameOf(el, role, label),
      text: textOf(el),
      ownText,
      id: el.id ?? '',
      nameAttr: el.getAttribute('name') ?? '',
      classes: Array.from(el.classList).slice(0, 10),
      placeholder: clean(el.getAttribute('placeholder')),
      label,
      testId: el.getAttribute('data-testid') ?? '',
      alt: clean(el.getAttribute('alt')),
      title: clean(el.getAttribute('title')),
      ariaLabel: clean(el.getAttribute('aria-label')),
      value: tag === 'input' && ['button', 'submit', 'reset'].includes(type) ? clean(input.value) : '',
      dataAttrs,
      visible,
      enabled: !disabled,
      editable,
      checkable: role === 'checkbox' || role === 'radio' || role === 'switch',
      selectable: tag === 'select' || role === 'listbox' || role === 'combobox',
      fileInput,
      container: containerOf(el),
      siblingText: siblingTextOf(el),
    });
  }
  if (args.store) {
    (window as unknown as Record<string, unknown>)['__qaLocatorHealer'] = kept;
  }
  return infos;
}

/** Identity check: does `el` (a candidate's single match) equal the stored element at `index`? */
export function isStoredElement(el: Element, index: number): boolean {
  const stored = (window as unknown as Record<string, unknown>)['__qaLocatorHealer'];
  return Array.isArray(stored) && stored[index] === el;
}

export function clearStoredElements(): void {
  delete (window as unknown as Record<string, unknown>)['__qaLocatorHealer'];
}
