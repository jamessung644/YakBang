import { useLayoutEffect, useRef } from 'react';
import { formatMedicineLabel } from '../lib/medicine-label';

/** Fit only the product label; retain a readable floor for exceptionally long names. */
function FittedLine({ children, className }: { children: string; className: string }) {
  const container = useRef<HTMLSpanElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const box = container.current;
    const label = text.current;
    if (!box || !label) return;
    let disposed = false;
    const fit = () => {
      if (disposed || !box.clientWidth) return;
      label.style.fontSize = '';
      const maximum = parseFloat(getComputedStyle(label).fontSize);
      const minimum = parseFloat(getComputedStyle(box).getPropertyValue('--medicine-min-size')) || 16;
      const naturalWidth = label.getBoundingClientRect().width;
      if (naturalWidth > box.clientWidth) {
        const fitted = Math.max(minimum, Math.floor(maximum * box.clientWidth / naturalWidth * 10) / 10);
        label.style.fontSize = `${fitted}px`;
      }
      box.scrollLeft = 0;
      box.dataset.overflow = String(label.getBoundingClientRect().width > box.clientWidth + 1);
    };
    fit();
    const resize = new ResizeObserver(fit);
    resize.observe(box);
    const preferences = new MutationObserver(fit);
    preferences.observe(document.documentElement, { attributes: true, attributeFilter: ['data-text-size'] });
    void document.fonts.ready.then(fit);
    return () => { disposed = true; resize.disconnect(); preferences.disconnect(); };
  }, [children]);
  return <span ref={container} className={`medicine-fit-line ${className}`}><span ref={text}>{children}</span></span>;
}

export function MedicineLabel({ name, showSecondary = false }: { name: string; showSecondary?: boolean }) {
  const label = formatMedicineLabel(name);
  return <span className="medicine-label" title={name}>
    <FittedLine className="medicine-label-name">{label.name}</FittedLine>
    {label.strength && <FittedLine className="medicine-label-strength">{label.strength}</FittedLine>}
    {showSecondary && label.secondary && <span className="medicine-label-secondary">({label.secondary})</span>}
  </span>;
}
