import { useEffect, useRef, useState } from 'preact/hooks';
import { t, type MessageKey } from '../lib/i18n';
import { Icon } from './Icon';

export interface ExportItem {
  id: string;
  label: MessageKey;
  onSelect(): void;
}

/** One Export button that opens a short list, instead of a row of buttons. */
/** `disabled` while nothing can be exported, e.g. after the worker that holds the session stopped. */
export function ExportMenu({ items, disabled = false }: { items: ExportItem[]; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  return (
    <div class="menu" ref={root}>
      <button type="button" class="small" aria-haspopup="menu" aria-expanded={open && !disabled} disabled={disabled} onClick={() => setOpen(!open)}>
        <Icon name="download" size={14} />
        {t('exportTitle')}
        <span class="menu-caret" aria-hidden="true" />
      </button>
      {open && !disabled && (
        <div class="menu-list" role="menu">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
            >
              {t(item.label)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
