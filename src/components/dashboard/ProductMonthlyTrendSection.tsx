"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
    Area,
    AreaChart,
    Bar,
    BarChart,
    CartesianGrid,
    LabelList,
    Legend,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from 'recharts';
import type { Theme, ThemeName } from '@/lib/themes';
import type { MonthlyStats } from '@/types/dashboard';
import type { UnitFilter } from '@/lib/unit-filter';
import { SectionHeader } from '@/components/dashboard/SectionHeader';

const FETCH_TIMEOUT_MS = 120000;

interface ProductMonthlyTrendSectionProps {
    product: string;
    startDate: string;
    endDate: string;
    unitFilter: UnitFilter;
    theme: Theme;
    currentTheme: ThemeName;
}

type KilnRow = {
    name: string;
    qtyp: number;
    qtycomp: number;
    qtyscrp: number;
    qtyrjct: number;
    pctComp: number;
    pctScrap: number;
    pctReject: number;
};

function isAbortError(error: unknown): boolean {
    return (
        (error instanceof DOMException && error.name === 'AbortError') ||
        (error instanceof Error && error.name === 'AbortError')
    );
}

export function ProductMonthlyTrendSection({
    product,
    startDate,
    endDate,
    unitFilter,
    theme,
    currentTheme,
}: ProductMonthlyTrendSectionProps) {
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [stats, setStats] = useState<MonthlyStats | null>(null);
    const [cpFilter, setCpFilter] = useState('ALL');
    const abortRef = useRef<AbortController | null>(null);
    const loadedKeyRef = useRef<string | null>(null);

    const requestKey = `${product}|${startDate}|${endDate}|${unitFilter}|${cpFilter}`;
    const dateReady = Boolean(product && startDate && endDate && startDate <= endDate);

    useEffect(() => {
        setCpFilter('ALL');
        setStats(null);
        loadedKeyRef.current = null;
        setError(null);
    }, [product]);

    useEffect(() => {
        if (!open || !dateReady) return;
        if (loadedKeyRef.current === requestKey) return;

        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        let timedOut = false;
        const timeoutId = window.setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, FETCH_TIMEOUT_MS);

        setLoading(true);
        setError(null);
        // Drop previous payload immediately so filters never show stale charts as "new".
        setStats(null);

        const cpParam = cpFilter !== 'ALL' ? `&m_cp=${encodeURIComponent(cpFilter)}` : '';
        const url =
            `/api/monthly-stats?product=${encodeURIComponent(product)}` +
            `&startDate=${startDate}&endDate=${endDate}&unit=${unitFilter}${cpParam}`;

        void fetch(url, { signal: controller.signal })
            .then(async (res) => {
                const body = await res.json();
                if (abortRef.current !== controller) return;
                if (body?.error) {
                    setStats(null);
                    loadedKeyRef.current = null;
                    setError(String(body.error));
                    return;
                }
                setStats(body as MonthlyStats);
                loadedKeyRef.current = requestKey;
            })
            .catch((err) => {
                if (isAbortError(err)) {
                    if (timedOut) {
                        setError(`Request timed out after ${FETCH_TIMEOUT_MS / 1000}s`);
                        loadedKeyRef.current = null;
                    }
                    return;
                }
                console.error(err);
                if (abortRef.current === controller) {
                    setStats(null);
                    loadedKeyRef.current = null;
                    setError(err instanceof Error ? err.message : 'Monthly trend failed');
                }
            })
            .finally(() => {
                clearTimeout(timeoutId);
                if (abortRef.current === controller) setLoading(false);
            });

        return () => {
            controller.abort();
            clearTimeout(timeoutId);
        };
    }, [open, dateReady, requestKey, product, startDate, endDate, unitFilter, cpFilter]);

    useEffect(() => () => abortRef.current?.abort(), []);

    const kilnData = useMemo(() => {
        if (!stats) return [] as KilnRow[];
        const map = new Map<string, { qtyp: number; qtycomp: number; qtyscrp: number; qtyrjct: number }>();
        for (const month of stats.months) {
            for (const kiln of month.kilns) {
                if (!map.has(kiln.m_kiln)) {
                    map.set(kiln.m_kiln, { qtyp: 0, qtycomp: 0, qtyscrp: 0, qtyrjct: 0 });
                }
                const row = map.get(kiln.m_kiln)!;
                row.qtyp += kiln.qtyp;
                row.qtycomp += kiln.qtycomp;
                row.qtyscrp += kiln.qtyscrp;
                row.qtyrjct += kiln.qtyrjct;
            }
        }
        return Array.from(map.entries())
            .map(([name, v]) => {
                const total = v.qtyp || 1;
                return {
                    name,
                    ...v,
                    pctComp: (v.qtycomp / total) * 100,
                    pctScrap: (v.qtyscrp / total) * 100,
                    pctReject: (v.qtyrjct / total) * 100,
                };
            })
            .filter((row) => row.name !== 'REWORK')
            .sort((a, b) => (b.qtyp !== a.qtyp ? b.qtyp - a.qtyp : b.pctComp - a.pctComp));
    }, [stats]);

    const cpOptions = useMemo(() => {
        const fromApi = stats?.cpOptions?.length ? stats.cpOptions : [];
        return ['ALL', ...fromApi.filter((cp) => cp && cp !== 'ALL')];
    }, [stats]);

    const muted = currentTheme === 'dark' ? '#9ca3af' : '#6b7280';
    const grid = currentTheme === 'dark' ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)';
    const tipBg = currentTheme === 'dark' ? '#141414' : '#fff';

    return (
        <div className={`${theme.cardBg} border ${theme.borderColor} rounded-2xl shadow-lg overflow-hidden`}>
            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                className={`w-full flex items-start gap-3 text-left p-4 sm:p-6 hover:opacity-90 transition-opacity`}
                aria-expanded={open}
            >
                <span className={`mt-0.5 shrink-0 ${theme.textMuted}`}>
                    {open ? <ChevronDown size={20} /> : <ChevronRight size={20} />}
                </span>
                <span className="min-w-0 flex-1">
                    <span className={`block text-base font-bold ${theme.textWhite}`}>Monthly Performance</span>
                    <span className={`block text-xs ${theme.textSecondary} mt-0.5`}>
                        Trends and kiln mix for the selected date range (loads when opened)
                    </span>
                </span>
                {open && loading && (
                    <span className={`text-[10px] font-bold ${theme.textMuted} animate-pulse shrink-0`}>
                        Updating…
                    </span>
                )}
            </button>

            {open && (
                <div className="px-4 pb-4 sm:px-6 sm:pb-6 space-y-4">
                    <div className="flex flex-wrap items-center gap-2">
                        <div className={`flex items-center gap-2 px-3 py-2 ${theme.inputBg} rounded-xl border ${theme.borderColor}`}>
                            <span className={`text-xs font-bold ${theme.textMuted}`}>CP:</span>
                            <select
                                value={cpFilter}
                                onChange={(e) => setCpFilter(e.target.value)}
                                className={`bg-transparent outline-none text-xs font-bold ${theme.textWhite} cursor-pointer`}
                                title="Monthly CP filter"
                            >
                                {cpOptions.map((cp) => (
                                    <option
                                        key={cp}
                                        value={cp}
                                        className={currentTheme === 'dark' ? 'bg-[#141414]' : 'bg-white'}
                                    >
                                        {cp}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {!dateReady && (
                        <p className={`text-xs font-bold ${theme.textMuted}`}>Select a valid date range first.</p>
                    )}
                    {error && (
                        <p className="text-xs font-bold text-red-400">{error}</p>
                    )}
                    {loading && !stats && (
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 animate-pulse" aria-busy="true">
                            <div className={`h-[260px] rounded-2xl border ${theme.borderColor} ${theme.inputBg}`} />
                            <div className={`h-[260px] rounded-2xl border ${theme.borderColor} ${theme.inputBg}`} />
                        </div>
                    )}

                    {stats && (
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                            <div className={`border ${theme.borderColor} rounded-2xl p-3 sm:p-4 min-w-0 ${theme.inputBg}`}>
                                <SectionHeader
                                    title="Monthly Performance Trends"
                                    subtitle="% Completed vs % Scrap vs % Reject"
                                    theme={theme}
                                />
                                <div className="h-[240px] sm:h-[300px] w-full min-w-0">
                                    <ResponsiveContainer width="100%" height="100%">
                                        <AreaChart
                                            data={stats.months}
                                            margin={{ top: 16, right: 20, left: 4, bottom: 4 }}
                                            stackOffset="expand"
                                        >
                                            <defs>
                                                <linearGradient id="paMonthlyComp" x1="0" y1="0" x2="0" y2="1">
                                                    <stop offset="5%" stopColor="#22c55e" stopOpacity={0.8} />
                                                    <stop offset="95%" stopColor="#22c55e" stopOpacity={0} />
                                                </linearGradient>
                                                <linearGradient id="paMonthlyScrap" x1="0" y1="0" x2="0" y2="1">
                                                    <stop offset="5%" stopColor="#ef4444" stopOpacity={0.8} />
                                                    <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
                                                </linearGradient>
                                                <linearGradient id="paMonthlyReject" x1="0" y1="0" x2="0" y2="1">
                                                    <stop offset="5%" stopColor="#f97316" stopOpacity={0.8} />
                                                    <stop offset="95%" stopColor="#f97316" stopOpacity={0} />
                                                </linearGradient>
                                            </defs>
                                            <CartesianGrid strokeDasharray="3 3" stroke={grid} vertical={false} />
                                            <XAxis
                                                dataKey="label"
                                                tick={{ fill: muted, fontSize: 11 }}
                                                axisLine={false}
                                                tickLine={false}
                                            />
                                            <YAxis
                                                tick={{ fill: muted, fontSize: 11 }}
                                                axisLine={false}
                                                tickLine={false}
                                                tickFormatter={(val) => `${(Number(val) * 100).toFixed(0)}%`}
                                            />
                                            <Tooltip
                                                contentStyle={{
                                                    backgroundColor: tipBg,
                                                    borderColor: theme.borderColor.replace('border-', ''),
                                                    borderRadius: '12px',
                                                }}
                                                itemStyle={{ fontSize: '12px', fontWeight: 'bold' }}
                                                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                                formatter={(value: any, name: any, item: any) => {
                                                    const total = item.payload.metrics.totalQtyp || 1;
                                                    const pct = (Number(value) / total) * 100;
                                                    return [`${Number(value).toLocaleString()} (${pct.toFixed(1)}%)`, name];
                                                }}
                                            />
                                            <Legend />
                                            <Area
                                                type="monotone"
                                                dataKey="metrics.totalScrap"
                                                stackId="1"
                                                stroke="#ef4444"
                                                fill="url(#paMonthlyScrap)"
                                                name="Scrap"
                                            />
                                            <Area
                                                type="monotone"
                                                dataKey="metrics.totalReject"
                                                stackId="1"
                                                stroke="#f97316"
                                                fill="url(#paMonthlyReject)"
                                                name="Reject"
                                            />
                                            <Area
                                                type="monotone"
                                                dataKey="metrics.totalQtycomp"
                                                stackId="1"
                                                stroke="#22c55e"
                                                fill="url(#paMonthlyComp)"
                                                name="Good"
                                            />
                                        </AreaChart>
                                    </ResponsiveContainer>
                                </div>
                            </div>

                            <div className={`border ${theme.borderColor} rounded-2xl p-3 sm:p-4 min-w-0 ${theme.inputBg}`}>
                                <SectionHeader
                                    title="Comparison by Kiln"
                                    subtitle="Good vs Scrap vs Reject"
                                    theme={theme}
                                />
                                <div className="h-[240px] sm:h-[300px] w-full min-w-0">
                                    <ResponsiveContainer width="100%" height="100%">
                                        <BarChart
                                            data={kilnData}
                                            layout="vertical"
                                            margin={{ top: 4, right: 20, left: 8, bottom: 4 }}
                                            stackOffset="expand"
                                        >
                                            <CartesianGrid
                                                strokeDasharray="3 3"
                                                horizontal={false}
                                                stroke={currentTheme === 'dark' ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)'}
                                            />
                                            <XAxis
                                                type="number"
                                                tick={{ fill: muted, fontSize: 10 }}
                                                axisLine={false}
                                                tickLine={false}
                                                tickFormatter={(val) => `${(Number(val) * 100).toFixed(0)}%`}
                                            />
                                            <YAxis
                                                dataKey="name"
                                                type="category"
                                                tick={{
                                                    fill: currentTheme === 'dark' ? '#fff' : '#000',
                                                    fontSize: 11,
                                                    fontWeight: 'bold',
                                                }}
                                                axisLine={false}
                                                tickLine={false}
                                                width={88}
                                            />
                                            <Tooltip
                                                cursor={{ fill: 'transparent' }}
                                                contentStyle={{
                                                    backgroundColor: tipBg,
                                                    borderColor: theme.borderColor.replace('border-', ''),
                                                    borderRadius: '12px',
                                                }}
                                                itemStyle={{ fontSize: '12px', fontWeight: 'bold' }}
                                                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                                formatter={(value: any, name: any, item: any) => {
                                                    const total = item.payload.qtyp;
                                                    const rawVal =
                                                        name === 'Scrap'
                                                            ? item.payload.qtyscrp
                                                            : name === 'Reject'
                                                              ? item.payload.qtyrjct
                                                              : item.payload.qtycomp;
                                                    const pct = total > 0 ? (rawVal / total) * 100 : 0;
                                                    return [`${rawVal.toLocaleString()} (${pct.toFixed(1)}%)`, name];
                                                }}
                                            />
                                            <Legend />
                                            <Bar dataKey="qtyscrp" name="Scrap" fill="#ef4444" stackId="a" barSize={28}>
                                                <LabelList
                                                    dataKey="pctScrap"
                                                    position="center"
                                                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                                    formatter={(v: any) => (Number(v) > 5 ? `${Number(v).toFixed(1)}%` : '')}
                                                    fill="white"
                                                    style={{ fontSize: '10px', fontWeight: 'bold' }}
                                                />
                                            </Bar>
                                            <Bar dataKey="qtyrjct" name="Reject" fill="#f97316" stackId="a" barSize={28}>
                                                <LabelList
                                                    dataKey="pctReject"
                                                    position="center"
                                                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                                    formatter={(v: any) => (Number(v) > 5 ? `${Number(v).toFixed(1)}%` : '')}
                                                    fill="white"
                                                    style={{ fontSize: '10px', fontWeight: 'bold' }}
                                                />
                                            </Bar>
                                            <Bar
                                                dataKey="qtycomp"
                                                name="Good"
                                                fill="#22c55e"
                                                stackId="a"
                                                radius={[0, 4, 4, 0]}
                                                barSize={28}
                                            >
                                                <LabelList
                                                    dataKey="pctComp"
                                                    position="center"
                                                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                                    formatter={(v: any) => (Number(v) > 5 ? `${Number(v).toFixed(1)}%` : '')}
                                                    fill="white"
                                                    style={{ fontSize: '10px', fontWeight: 'bold' }}
                                                />
                                            </Bar>
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>
                            </div>
                        </div>
                    )}

                    {!loading && !error && stats && stats.months.length === 0 && (
                        <p className={`text-xs font-bold ${theme.textMuted}`}>No monthly data for this range.</p>
                    )}
                </div>
            )}
        </div>
    );
}
