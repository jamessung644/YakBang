import type { Interaction } from '../types';

function normalize(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('en-US').replace(/\s+/gu, '');
}

function matches(query: string, name: string, aliases: string[]): boolean {
  if (!query) return true;
  return [name, ...aliases].some((value) => normalize(value).includes(query));
}

/** Literal catalogue search only: never infer an unlisted drug or safety verdict. */
export function searchInteractions(
  items: Interaction[],
  drugQuery: string,
  foodQuery: string,
): Interaction[] {
  const drug = normalize(drugQuery);
  const food = normalize(foodQuery);
  return items.filter((item) => matches(drug, item.drug, item.drugAliases)
    && matches(food, item.food, item.foodAliases));
}
