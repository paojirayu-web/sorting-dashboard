import { extractGlazeCode, extractGlazeKey } from '@/lib/qtyproc';
import { formatProductDescription } from '@/lib/utils';
import type { ProductItem } from '@/types/dashboard';

export type WareOption = {
    /** Ware family code, e.g. JRSB96 */
    value: string;
    label: string;
    searchText: string;
    glazeCount: number;
    glazes: string[];
};

/**
 * Ware code from WW descriptions like "W/W JRSB96/G7386 SPRAY…".
 * Takes the token immediately before the glaze slash.
 */
export function extractWareCode(desc: string | null | undefined): string | null {
    if (!desc) return null;
    const cleaned = formatProductDescription(String(desc)).replace(/\s+/g, ' ').trim();
    if (!cleaned) return null;
    const slash = cleaned.indexOf('/');
    if (slash <= 0) return null;
    const left = cleaned.slice(0, slash).trim();
    const token = left.split(/\s+/).filter(Boolean).pop();
    if (!token) return null;
    if (!/^[A-Za-z][A-Za-z0-9]{2,}$/.test(token)) return null;
    return token.toUpperCase();
}

export { extractGlazeCode, extractGlazeKey };

/** Build searchable ware families from the WW product list (full glaze variants collapsed). */
export function buildWareOptions(products: ProductItem[]): WareOption[] {
    const map = new Map<string, { glazes: Set<string>; samples: string[] }>();

    for (const item of products) {
        const value = String(item.value || '');
        if (!value || value.startsWith('DW:') || value.startsWith('OG:')) continue;
        const ware = extractWareCode(value);
        if (!ware) continue;
        const glaze = extractGlazeKey(value) || '(none)';
        let entry = map.get(ware);
        if (!entry) {
            entry = { glazes: new Set(), samples: [] };
            map.set(ware, entry);
        }
        entry.glazes.add(glaze);
        if (entry.samples.length < 3) entry.samples.push(formatProductDescription(value));
    }

    return Array.from(map.entries())
        .map(([ware, entry]) => {
            const glazes = Array.from(entry.glazes).filter((g) => g !== '(none)').sort();
            const count = glazes.length || entry.glazes.size;
            return {
                value: ware,
                label: `${ware} · ${count} glaze${count === 1 ? '' : 's'}`,
                searchText: `${ware} ${glazes.join(' ')} ${entry.samples.join(' ')}`.toLowerCase(),
                glazeCount: count,
                glazes,
            };
        })
        .sort((a, b) => a.value.localeCompare(b.value));
}

export function wareMatchesSearch(option: WareOption, query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return option.searchText.includes(q) || option.value.toLowerCase().includes(q);
}

export function shortProductLabel(desc1: string): string {
    const glaze = extractGlazeKey(desc1);
    const ware = extractWareCode(desc1);
    if (ware && glaze) return `${ware}/${glaze}`;
    return formatProductDescription(desc1) || desc1;
}
