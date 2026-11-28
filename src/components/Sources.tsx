import { ArrowUpRight, ShieldCheck } from 'lucide-react';
import type { Source } from '../types';

export function Sources({ sources }: { sources: Source[] }) {
  return <details className="sources">
    <summary><ShieldCheck size={18} />출처</summary>
    <div>{sources.map(source => <a key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.label}<ArrowUpRight size={16} /></a>)}</div>
  </details>;
}
