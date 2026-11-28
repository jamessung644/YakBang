export type MedicineLabel = {
  /** Product name, including any dosage-form or release qualifier. */
  name: string;
  /** Explicit strength from the product name; never an inferred dose. */
  strength: string | null;
  /** A trailing parenthetical annotation, without the outer parentheses. */
  secondary: string | null;
  /** Unmodified identity for accessible labels and the official detail view. */
  fullName: string;
};

const NUMBER = String.raw`\d+(?:,\d{3})*(?:\.\d+)?`;
const UNIT = String.raw`(?:마이크로그램|마이크로그람|밀리그램|밀리그람|밀리리터|국제단위|그램|그람|리터|mcg|[μµ]g|mg|kg|mL|ml|IU|g|L|%)`;
const STRENGTH = new RegExp(String.raw`((?:${NUMBER}\s*(?:${UNIT})?\s*(?:\/|\+|:)\s*)*${NUMBER}\s*${UNIT})\s*$`, 'i');
const FORMULATION = /서방|속방|장용|지속|방출|분산|츄어블|씹어|구강|연질|경질|정제|캡슐|주사|액제|분말|산제|세립|필름|패취|패치|흡입|경구|외용|어린이|소아|성인|^정$/i;

function trailingAnnotation(value: string): { name: string; secondary: string | null } {
  if (!value.endsWith(')')) return { name: value, secondary: null };
  let depth = 0;
  for (let index = value.length - 1; index >= 0; index -= 1) {
    if (value[index] === ')') depth += 1;
    if (value[index] !== '(') continue;
    depth -= 1;
    if (depth !== 0) continue;
    const name = value.slice(0, index).trim();
    const annotation = value.slice(index + 1, -1).trim();
    // Keep formulation annotations in the visible identity rather than
    // treating them as an optional ingredient explanation.
    if (!name || !annotation || FORMULATION.test(annotation) || /[()]/.test(name)) break;
    return { name, secondary: annotation };
  }
  return { name: value, secondary: null };
}

function compactUnits(value: string): string {
  return value
    .replace(/마이크로(?:그램|그람)/g, 'μg')
    .replace(/밀리(?:그램|그람)/g, 'mg')
    .replace(/밀리리터/g, 'mL')
    .replace(/국제단위/g, 'IU')
    .replace(/그램|그람/g, 'g')
    .replace(/리터/g, 'L')
    .replace(/\s+/g, '');
}

/**
 * Layout-only formatting: preserves product identity and never derives a
 * strength, ingredient, prescribed dose, or equivalent formulation.
 * Unrecognized/ambiguous suffixes remain together in the name.
 */
export function formatMedicineLabel(fullName: string): MedicineLabel {
  const { name: annotatedName, secondary } = trailingAnnotation(fullName.trim());
  const match = STRENGTH.exec(annotatedName);
  if (!match || match.index === 0) return { name: annotatedName, strength: null, secondary, fullName };
  const prefix = annotatedName.slice(0, match.index);
  // Do not split an alphanumeric brand token (e.g. B12500mg) or a partial
  // malformed number/ratio at its final numeric fragment.
  if (/[A-Za-z\d.,/+:~×*-]$/.test(prefix)) return { name: annotatedName, strength: null, secondary, fullName };
  const name = prefix.trim();
  if (!name) return { name: annotatedName, strength: null, secondary, fullName };
  return { name, strength: compactUnits(match[1]), secondary, fullName };
}
