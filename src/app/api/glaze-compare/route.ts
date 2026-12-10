import { NextResponse } from 'next/server';
import { isC1SpecialReason } from '@/lib/c1-special-reason';
import { ANALYSIS_AUTO_LOOKBACK_YEARS } from '@/lib/analysis-date-range';
import { querySortSources } from '@/lib/sort-query';
import { SORT_VIEW_TOKEN } from '@/lib/sort-source';
import { sqlNString } from '@/lib/sql-params';
import { mapSubTypToBucket } from '@/lib/sub-typ';
import { buildUnitFilterSql, parseUnitFilterParam } from '@/lib/unit-filter';
import { toFiniteNumber } from '@/lib/utils';
import { extractGlazeKey, extractWareCode, shortProductLabel } from '@/lib/ware-glaze';

type SqlRow = Record<string, unknown>;

type GlazeBucket = {
    glaze: string;
    sampleDesc: string;
    totalQtyp: number;
    totalQtycomp: number;
    totalScrap: number;
    totalReject: number;
    scrapMap: Map<string, number>;
    rejectMap: Map<string, number>;
};

type MonthGlaze = { qtyp: number; qtycomp: number };

function emptyBucket(glaze: string, sampleDesc: string): GlazeBucket {
    return {
        glaze,
        sampleDesc,
        totalQtyp: 0,
        totalQtycomp: 0,
        totalScrap: 0,
        totalReject: 0,
        scrapMap: new Map(),
        rejectMap: new Map(),
    };
}

function computedCp(mCp: string, isRound1: boolean): string {
    const cp = (mCp || 'Unknown').trim();
    if (!isRound1) return cp;
    return cp === 'C' ? 'C1' : `${cp} (Round 1)`;
}

function rates(qtyp: number, qtycomp: number, scrap: number, reject: number) {
    const total = qtyp || 1;
    return {
        compRate: ((qtycomp / total) * 100).toFixed(1),
        scrapRate: ((scrap / total) * 100).toFixed(1),
        rejectRate: ((reject / total) * 100).toFixed(1),
    };
}

function topReasons(map: Map<string, number>, denom: number, limit = 5) {
    return Array.from(map.entries())
        .map(([rsn_desc, qty]) => ({
            rsn_desc,
            qty,
            percentage: denom > 0 ? ((qty / denom) * 100).toFixed(1) : '0',
        }))
        .sort((a, b) => b.qty - a.qty)
        .slice(0, limit);
}

function monthLabel(ym: string): string {
    const [y, m] = ym.split('-').map(Number);
    if (!y || !m) return ym;
    const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${names[m - 1]} ${String(y).slice(2)}`;
}

type DefectMatrixCell = { qty: number; rate: number };
type DefectMatrixRow = {
    rsn_desc: string;
    totalQty: number;
    byGlaze: Record<string, DefectMatrixCell>;
};
type DefectMatrix = {
    glazes: string[];
    rows: DefectMatrixRow[];
};

/** Top defects across all glazes × each glaze rate vs processed qty. */
function buildDefectMatrix(
    buckets: Map<string, GlazeBucket>,
    glazeOrder: string[],
    kind: 'scrap' | 'reject',
    topN = 8,
): DefectMatrix {
    const totals = new Map<string, number>();
    for (const glaze of glazeOrder) {
        const bucket = buckets.get(glaze);
        if (!bucket) continue;
        const map = kind === 'scrap' ? bucket.scrapMap : bucket.rejectMap;
        map.forEach((qty, rsn) => {
            totals.set(rsn, (totals.get(rsn) || 0) + qty);
        });
    }
    const defects = Array.from(totals.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, topN)
        .map(([rsn]) => rsn);

    const rows: DefectMatrixRow[] = defects.map((rsn_desc) => {
        const byGlaze: Record<string, DefectMatrixCell> = {};
        for (const glaze of glazeOrder) {
            const bucket = buckets.get(glaze);
            const qty = bucket
                ? (kind === 'scrap' ? bucket.scrapMap : bucket.rejectMap).get(rsn_desc) || 0
                : 0;
            const qtyp = bucket?.totalQtyp || 0;
            byGlaze[glaze] = {
                qty,
                rate: qtyp > 0 ? Number(((qty / qtyp) * 100).toFixed(2)) : 0,
            };
        }
        return {
            rsn_desc,
            totalQty: totals.get(rsn_desc) || 0,
            byGlaze,
        };
    });

    return { glazes: glazeOrder, rows };
}

export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const wareRaw = (searchParams.get('ware') || '').trim().toUpperCase();
        const mCpFilter = (searchParams.get('m_cp') || 'ALL').trim();
        const unitFilter = parseUnitFilterParam(searchParams.get('unit'));
        const unitSql = buildUnitFilterSql(unitFilter, 'WW');

        if (!/^[A-Z][A-Z0-9]{2,}$/.test(wareRaw)) {
            return NextResponse.json({ error: 'Valid ware code is required (e.g. JRSB96)' }, { status: 400 });
        }

        const currentYear = new Date().getFullYear();
        const minAllowedDate = `${currentYear - ANALYSIS_AUTO_LOOKBACK_YEARS}-01-01`;
        const startDate = searchParams.get('startDate') || `${currentYear - 1}-01-01`;
        const endDate = searchParams.get('endDate') || new Date().toISOString().slice(0, 10);

        if (startDate < minAllowedDate) {
            return NextResponse.json({
                error: `Date range exceeded safety limit. Data is available from ${minAllowedDate} onwards.`,
            }, { status: 400 });
        }
        if (startDate > endDate) {
            return NextResponse.json({ error: 'Invalid date range' }, { status: 400 });
        }

        const wareSql = `(
            UPPER(RTRIM(LTRIM(ISNULL(pt_desc1, '')))) LIKE ${sqlNString(`W/W ${wareRaw}/%`)}
            OR UPPER(RTRIM(LTRIM(ISNULL(pt_desc1, '')))) LIKE ${sqlNString(`D/W ${wareRaw}/%`)}
            OR UPPER(RTRIM(LTRIM(ISNULL(pt_desc1, '')))) LIKE ${sqlNString(`${wareRaw}/%`)}
            OR UPPER(RTRIM(LTRIM(ISNULL(pt_desc1, '')))) LIKE ${sqlNString(`% ${wareRaw}/%`)}
        )`;

        const dateFilter = `AND m_date >= '${startDate}' AND m_date < DATEADD(day, 1, '${endDate}')`;
        const t0 = Date.now();

        const [jobsResult, reasonsResult] = await Promise.all([
            querySortSources<SqlRow>(
                `
                SELECT
                    CONVERT(varchar(10), CAST(m_date AS date), 120) AS m_date,
                    m_doc,
                    m_job,
                    m_kiln,
                    UPPER(RTRIM(LTRIM(m_cp))) AS m_cp,
                    MAX(CASE WHEN m_user LIKE 'somboon%' THEN 1 ELSE 0 END) AS is_round1,
                    MAX(qtyp) AS qtyp,
                    SUM(CASE WHEN UPPER(RTRIM(LTRIM(ISNULL(sub_typ, '')))) = 'A' THEN ISNULL(sub_qty, 0) ELSE 0 END) AS qty_grade_a,
                    MAX(qtycomp) AS qtycomp,
                    MAX(qtyscrp) AS qtyscrp,
                    MAX(qtyrjct) AS qtyrjct,
                    MAX(pt_desc1) AS pt_desc1
                FROM ${SORT_VIEW_TOKEN} WITH (NOLOCK)
                WHERE ${wareSql}
                    AND ${unitSql}
                    AND m_part NOT LIKE '143%'
                    ${dateFilter}
                GROUP BY CAST(m_date AS date), m_doc, m_job, m_kiln, UPPER(RTRIM(LTRIM(m_cp)))
                OPTION (RECOMPILE)
                `,
                { sources: ['kilndb'], required: true },
            ),
            querySortSources<SqlRow>(
                `
                SELECT
                    CONVERT(varchar(10), CAST(m_date AS date), 120) AS m_date,
                    m_doc,
                    m_job,
                    m_kiln,
                    UPPER(RTRIM(LTRIM(m_cp))) AS m_cp,
                    MAX(pt_desc1) AS pt_desc1,
                    RTRIM(LTRIM(sub_typ)) AS sub_typ,
                    RTRIM(LTRIM(rsn_desc)) AS rsn_desc,
                    SUM(sub_qty) AS sub_qty,
                    MAX(CASE WHEN m_user LIKE 'somboon%' THEN 1 ELSE 0 END) AS is_round1
                FROM ${SORT_VIEW_TOKEN} WITH (NOLOCK)
                WHERE ${wareSql}
                    AND ${unitSql}
                    AND m_part NOT LIKE '143%'
                    ${dateFilter}
                    AND rsn_desc IS NOT NULL
                    AND RTRIM(LTRIM(rsn_desc)) != ''
                GROUP BY CAST(m_date AS date), m_doc, m_job, m_kiln, UPPER(RTRIM(LTRIM(m_cp))), RTRIM(LTRIM(sub_typ)), RTRIM(LTRIM(rsn_desc))
                OPTION (RECOMPILE)
                `,
                { sources: ['kilndb'] },
            ),
        ]);

        const buckets = new Map<string, GlazeBucket>();
        const jobGlaze = new Map<string, string>();
        const jobCp = new Map<string, string>();
        const availableCPs = new Set<string>();
        const monthGlaze = new Map<string, Map<string, MonthGlaze>>();

        for (const row of jobsResult.recordset) {
            const desc1 = String(row.pt_desc1 || '');
            const parsedWare = extractWareCode(desc1);
            if (parsedWare !== wareRaw) continue;

            const isRound1 = Number(row.is_round1) === 1;
            const cp = computedCp(String(row.m_cp || ''), isRound1);
            availableCPs.add(cp);
            if (mCpFilter && mCpFilter !== 'ALL' && cp !== mCpFilter) continue;

            const glaze = extractGlazeKey(desc1) || '(unknown)';
            const key = `${row.m_date}|${row.m_doc}|${row.m_job}|${row.m_kiln}|${row.m_cp}`;
            jobGlaze.set(key, glaze);
            jobCp.set(key, cp);

            let bucket = buckets.get(glaze);
            if (!bucket) {
                bucket = emptyBucket(glaze, desc1);
                buckets.set(glaze, bucket);
            }
            const qtyp = toFiniteNumber(row.qtyp) || toFiniteNumber(row.qty_grade_a);
            const qtycomp = toFiniteNumber(row.qtycomp);
            bucket.totalQtyp += qtyp;
            bucket.totalQtycomp += qtycomp;
            bucket.totalScrap += toFiniteNumber(row.qtyscrp);
            bucket.totalReject += toFiniteNumber(row.qtyrjct);
            if (!bucket.sampleDesc && desc1) bucket.sampleDesc = desc1;

            const month = String(row.m_date || '').slice(0, 7);
            if (/^\d{4}-\d{2}$/.test(month)) {
                let byGlaze = monthGlaze.get(month);
                if (!byGlaze) {
                    byGlaze = new Map();
                    monthGlaze.set(month, byGlaze);
                }
                let cell = byGlaze.get(glaze);
                if (!cell) {
                    cell = { qtyp: 0, qtycomp: 0 };
                    byGlaze.set(glaze, cell);
                }
                cell.qtyp += qtyp;
                cell.qtycomp += qtycomp;
            }
        }

        for (const row of reasonsResult.recordset) {
            const desc1 = String(row.pt_desc1 || '');
            const key = `${row.m_date}|${row.m_doc}|${row.m_job}|${row.m_kiln}|${row.m_cp}`;
            const cp = jobCp.get(key) || computedCp(String(row.m_cp || ''), Number(row.is_round1) === 1);
            availableCPs.add(cp);
            if (mCpFilter && mCpFilter !== 'ALL' && cp !== mCpFilter) continue;
            if (extractWareCode(desc1) && extractWareCode(desc1) !== wareRaw) continue;

            const glaze = jobGlaze.get(key) || extractGlazeKey(desc1) || '(unknown)';
            let bucket = buckets.get(glaze);
            if (!bucket) {
                bucket = emptyBucket(glaze, desc1);
                buckets.set(glaze, bucket);
            }

            const rsnDesc = String(row.rsn_desc || '').trim();
            const qty = toFiniteNumber(row.sub_qty);
            if ((cp === 'C1' || cp.includes('(Round 1)')) && isC1SpecialReason(rsnDesc)) {
                bucket.totalQtycomp += qty;
                const month = String(row.m_date || '').slice(0, 7);
                if (/^\d{4}-\d{2}$/.test(month)) {
                    const byGlaze = monthGlaze.get(month);
                    const cell = byGlaze?.get(glaze);
                    if (cell) cell.qtycomp += qty;
                }
                continue;
            }
            const mapped = mapSubTypToBucket(String(row.sub_typ || ''));
            if (!mapped) continue;
            const map = mapped === 'C' ? bucket.scrapMap : bucket.rejectMap;
            map.set(rsnDesc, (map.get(rsnDesc) || 0) + qty);
        }

        const glazes = Array.from(buckets.values())
            .map((bucket) => {
                let scrap = 0;
                let reject = 0;
                bucket.scrapMap.forEach((qty) => { scrap += qty; });
                bucket.rejectMap.forEach((qty) => { reject += qty; });
                if (scrap > 0) bucket.totalScrap = scrap;
                if (reject > 0) bucket.totalReject = reject;
                const metricRates = rates(
                    bucket.totalQtyp,
                    bucket.totalQtycomp,
                    bucket.totalScrap,
                    bucket.totalReject,
                );
                return {
                    glaze: bucket.glaze,
                    label: shortProductLabel(bucket.sampleDesc) || `${wareRaw}/${bucket.glaze}`,
                    sampleDesc: bucket.sampleDesc,
                    metrics: {
                        totalQtyp: bucket.totalQtyp,
                        totalQtycomp: bucket.totalQtycomp,
                        totalScrap: bucket.totalScrap,
                        totalReject: bucket.totalReject,
                        ...metricRates,
                    },
                    topScrap: topReasons(bucket.scrapMap, bucket.totalScrap || 1),
                    topReject: topReasons(bucket.rejectMap, bucket.totalReject || 1),
                };
            })
            .filter((row) => row.metrics.totalQtyp > 0 || row.metrics.totalScrap > 0 || row.metrics.totalReject > 0)
            .sort((a, b) => b.metrics.totalQtyp - a.metrics.totalQtyp);

        const glazeOrder = glazes.map((g) => g.glaze);
        const trendGlazes = glazeOrder.slice(0, 10);
        const yieldTrend = Array.from(monthGlaze.keys())
            .sort()
            .map((month) => {
                const byGlaze = monthGlaze.get(month)!;
                const point: Record<string, string | number | null> = {
                    month,
                    label: monthLabel(month),
                };
                for (const glaze of trendGlazes) {
                    const cell = byGlaze.get(glaze);
                    point[glaze] = cell && cell.qtyp > 0
                        ? Number(((cell.qtycomp / cell.qtyp) * 100).toFixed(1))
                        : null;
                }
                return point;
            });

        const scrapMatrix = buildDefectMatrix(buckets, glazeOrder, 'scrap', 8);
        const rejectMatrix = buildDefectMatrix(buckets, glazeOrder, 'reject', 8);

        const overall = glazes.reduce(
            (acc, row) => {
                acc.totalQtyp += row.metrics.totalQtyp;
                acc.totalQtycomp += row.metrics.totalQtycomp;
                acc.totalScrap += row.metrics.totalScrap;
                acc.totalReject += row.metrics.totalReject;
                return acc;
            },
            { totalQtyp: 0, totalQtycomp: 0, totalScrap: 0, totalReject: 0 },
        );

        const cpOptions = Array.from(availableCPs).sort((a, b) => {
            if (a === 'C1' && b !== 'C1') return -1;
            if (b === 'C1' && a !== 'C1') return 1;
            if (a === 'C' && b !== 'C') return -1;
            if (b === 'C' && a !== 'C') return 1;
            return a.localeCompare(b);
        });

        console.info(
            `[glaze-compare] ${Date.now() - t0}ms ware=${wareRaw} cp=${mCpFilter} glazes=${glazes.length} months=${yieldTrend.length}`,
        );

        return NextResponse.json({
            ware: wareRaw,
            dateRange: { minDate: startDate, maxDate: endDate },
            cpOptions,
            overall: {
                ...overall,
                ...rates(overall.totalQtyp, overall.totalQtycomp, overall.totalScrap, overall.totalReject),
            },
            glazes,
            trendGlazes,
            yieldTrend,
            scrapMatrix,
            rejectMatrix,
        });
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Glaze compare failed';
        console.error('glaze-compare error:', error);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
