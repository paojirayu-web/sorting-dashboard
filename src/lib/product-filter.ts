import { getKilnSortDirectConnection, getSdbConnection } from '@/lib/db';
import { sourcesForProduct } from '@/lib/sort-source';
import { sqlNString } from '@/lib/sql-params';

type ProductMatch = {
    pt_desc1?: string;
    pt_desc2?: string;
    partPrefix?: string;
};

/**
 * Product Analysis still receives the display name (pt_desc1 / DW / OG key).
 * The sort view is slow when filtered by those description columns, so the
 * name is resolved to m_part values first and later queries use that list.
 */
function parseProductMatch(product: string): ProductMatch {
    if (product.startsWith('OG:')) {
        const rest = product.slice(3);
        const sepIdx = rest.indexOf('|||');
        if (sepIdx !== -1) {
            return {
                pt_desc2: rest.slice(0, sepIdx),
                pt_desc1: rest.slice(sepIdx + 3),
            };
        }
        return { pt_desc1: rest };
    }
    if (product.startsWith('DW:')) {
        const rest = product.slice(3);
        const sepIdx = rest.indexOf('|||');
        if (sepIdx !== -1) {
            return {
                pt_desc2: rest.slice(0, sepIdx),
                pt_desc1: rest.slice(sepIdx + 3),
                partPrefix: '143',
            };
        }
        return { pt_desc2: rest, partPrefix: '143' };
    }
    return { pt_desc1: product };
}

function ptMstrWhere(match: ProductMatch): string {
    const clauses: string[] = [];
    if (match.pt_desc1 != null) {
        clauses.push(`pt_desc1 = ${sqlNString(match.pt_desc1)}`);
    }
    if (match.pt_desc2 != null) {
        clauses.push(`pt_desc2 = ${sqlNString(match.pt_desc2)}`);
    }
    if (match.partPrefix) {
        clauses.push(`pt_part LIKE '${match.partPrefix}%'`);
    }
    return clauses.join(' AND ') || '1=0';
}

export function buildMPartFilter(parts: string[]): string {
    const unique = [...new Set(parts.map((part) => part.trim()).filter(Boolean))];
    if (unique.length === 0) return '1=0';
    return `m_part IN (${unique.map((part) => sqlNString(part)).join(', ')})`;
}

/**
 * Builds the SQL WHERE condition for filtering by product.
 * Products with a "DW:" prefix target kilndb 143 (DW Inglaze).
 * Products with an "OG:" prefix target Db_Sorting_SDB (DW Onglaze).
 * All other products target kilndb 142 (WW).
 *
 * Prefer resolveProductFilter() for view queries. Description predicates on
 * dbo.v_rpt_sort can take minutes; m_part literals stay in the low seconds.
 */
export function buildProductFilter(product: string): string {
    const match = parseProductMatch(product);
    const clauses: string[] = [];
    if (match.pt_desc2 != null) {
        clauses.push(`pt_desc2 = ${sqlNString(match.pt_desc2)}`);
    }
    if (match.pt_desc1 != null) {
        clauses.push(`pt_desc1 = ${sqlNString(match.pt_desc1)}`);
    }
    if (match.partPrefix) {
        clauses.push(`m_part LIKE '${match.partPrefix}%'`);
    }
    return clauses.join(' AND ') || '1=0';
}

export async function resolveProductParts(product: string): Promise<string[]> {
    const source = sourcesForProduct(product)[0];
    const pool = source === 'sdb' ? await getSdbConnection() : await getKilnSortDirectConnection();
    const result = await pool.request().query(`
        SELECT DISTINCT RTRIM(LTRIM(pt_part)) AS pt_part
        FROM dbo.pt_mstr WITH (NOLOCK)
        WHERE ${ptMstrWhere(parseProductMatch(product))}
    `);
    return result.recordset
        .map((row: { pt_part?: string | null }) => String(row.pt_part || '').trim())
        .filter(Boolean);
}

export async function resolveProductFilter(product: string): Promise<string> {
    const started = Date.now();
    const parts = await resolveProductParts(product);
    const filter = buildMPartFilter(parts);
    console.info(
        `[product-filter] ${Date.now() - started}ms parts=${parts.length} product=${product.slice(0, 60)}`,
    );
    return filter;
}
