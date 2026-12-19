import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlarmClock, ArrowDownToLine, ArrowLeft, ArrowRight, BedDouble, Building2, Check, ChevronDown, CircleDollarSign, Clock3, Eye, EyeOff, FileText, LayoutGrid, List, Plus, Printer, Search, Send, Trash2, Users, WalletCards, X } from 'lucide-react';
import { api } from '../lib/api';
import { PageHeading, EmptyState, Button } from '../components/ui';
import { useFeedback } from '../components/feedbackContext';
import { useAuth } from '../state/useAuth';
import { chargePeriodLabel, downloadCheckoutSummaryPdf, downloadReceiptPdf, openReportPrintView, printCheckoutSummaryPdf, printReceiptPdf, shareReceiptPdf, type CheckoutSummaryPdfData } from '../lib/receiptPdf';
import { SearchableSelect } from '../components/SearchableSelect';
import { ResidentSearchSelect } from '../components/ResidentSearchSelect';
import './whatsappInbox.css';

// API payloads are validated on the server; individual screens narrow fields as they render them.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;
const money = (paise = 0) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(paise / 100);
const dateText = (date?: string) => date ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date(date)) : '—';
const amountWords = (paise: number) => {
  const small = ['Zero','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen']; const tens = ['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
  const underThousand = (n: number): string => { const parts: string[] = []; if (n >= 100) { parts.push(`${small[Math.floor(n / 100)]} Hundred`); n %= 100; } if (n >= 20) { parts.push(tens[Math.floor(n / 10)]!); n %= 10; } if (n > 0) parts.push(small[n]!); return parts.join(' '); };
  let remaining = Math.floor(paise / 100); const words: string[] = [];
  for (const [unit, label] of [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand'], [1, '']] as const) { const count = Math.floor(remaining / unit); if (count) { words.push(`${underThousand(count)}${label ? ` ${label}` : ''}`); remaining %= unit; } }
  const cents = paise % 100; return `Rupees ${words.join(' ') || 'Zero'}${cents ? ` and ${underThousand(cents)} Paise` : ''} only`;
};
function billingMonthStart(offset: number) { const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).formatToParts(new Date()); const year = Number(parts.find((part) => part.type === 'year')?.value); const month = Number(parts.find((part) => part.type === 'month')?.value); const target = new Date(year, month - 1 + offset, 1); return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-01`; }
function businessToday() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
function businessDateKey(date: string | Date) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(date)); }
function businessDatePlusDays(value: string | Date, days: number) { const date = new Date(value); const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date); const year = Number(parts.find((part) => part.type === 'year')?.value); const month = Number(parts.find((part) => part.type === 'month')?.value); const day = Number(parts.find((part) => part.type === 'day')?.value); return new Date(Date.UTC(year, month - 1, day + days, 12)); }
function monthEndDate(periodKey: string) { const [year, month] = periodKey.split('-').map(Number); return `${periodKey}-${String(new Date(Date.UTC(year!, month!, 0)).getUTCDate()).padStart(2, '0')}`; }
function billingDay(date?: string | Date) { return date ? Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', day: 'numeric' }).format(new Date(date))) : 1; }
function rentCycleStartPeriodFor(date: string, dueDay: number) { const [year = 2000, month = 1, day = 1] = businessDateKey(date).split('-').map(Number); const currentAnniversary = Math.min(Math.max(1, dueDay), new Date(Date.UTC(year, month, 0)).getUTCDate()); if (day >= currentAnniversary) return `${year}-${String(month).padStart(2, '0')}`; const previous = new Date(Date.UTC(year, month - 2, 1)); return `${previous.getUTCFullYear()}-${String(previous.getUTCMonth() + 1).padStart(2, '0')}`; }
function chargePeriodText(charge: Json) { return chargePeriodLabel(charge) || '—'; }
function receiptBilledPeriods(breakdown: Json[] = []) { return [...new Set(breakdown.map((item) => chargePeriodText(item.charge ?? {})).filter((period) => period !== '—'))].join(' · ') || 'No charge linked'; }
const nextBillingDate = () => billingMonthStart(1);
function useData<T>(path: string, enabled = true, options: { keepPreviousData?: boolean; keepDataOnRefresh?: boolean } = {}) {
  const keepPreviousData = options.keepPreviousData ?? false;
  const keepDataOnRefresh = options.keepDataOnRefresh ?? false;
  const previousPath = useRef(path);
  const [data, setData] = useState<T | null>(null); const [error, setError] = useState(''); const [reload, setReload] = useState(0);
  useEffect(() => { let active = true; if (!keepPreviousData && !(keepDataOnRefresh && previousPath.current === path)) setData(null); previousPath.current = path; setError(''); if (!enabled) return () => { active = false; }; api.get<T>(path).then((value) => { if (active) setData(value); }).catch((e: Error) => { if (active) setError(e.message); }); return () => { active = false; }; }, [path, reload, enabled, keepPreviousData, keepDataOnRefresh]);
  const refresh = useCallback(() => setReload((n) => n + 1), []);
  return { data, error, refresh };
}
function Notice({ children, tone = 'success' }: { children: ReactNode; tone?: 'success' | 'error' }) { return <div className={`business-notice notice-${tone}`} role="status">{children}</div>; }
function DataState({ error, loading = false, loadingContent, children }: { error: string; loading?: boolean; loadingContent?: ReactNode; children: ReactNode }) { return error ? <Notice tone="error">{error}</Notice> : loading ? <>{loadingContent ?? <div className="business-loading" role="status">Loading records...</div>}</> : <>{children}</>; }
function DashboardSkeletonList({ rows = 3, variant = 'rows' }: { rows?: number; variant?: 'rows' | 'reminders' | 'payments' }) {
  return <div className={`dashboard-skeleton-list dashboard-skeleton-list-${variant}`} role="status" aria-label="Loading dashboard records">{Array.from({ length: rows }, (_, index) => <div className="dashboard-skeleton-row" key={index} aria-hidden="true"><span className="dashboard-skeleton-avatar"/><span className="dashboard-skeleton-copy"><i className="dashboard-skeleton-block dashboard-skeleton-line-wide"/><i className="dashboard-skeleton-block dashboard-skeleton-line-short"/></span><i className="dashboard-skeleton-block dashboard-skeleton-end"/></div>)}</div>;
}
function DashboardOverviewSkeleton() {
  return <section className="dashboard-overview-grid" aria-label="Loading dashboard summary" aria-busy="true"><article className="dashboard-overview-card dashboard-collections-card dashboard-overview-skeleton"><div className="dashboard-overview-heading"><div><i className="dashboard-skeleton-block dashboard-skeleton-line-short"/><i className="dashboard-skeleton-block dashboard-skeleton-title"/></div><i className="dashboard-skeleton-block dashboard-skeleton-link"/></div><div className="dashboard-skeleton-facts">{Array.from({ length: 3 }, (_, index) => <div className="dashboard-skeleton-fact" key={index}><i className="dashboard-skeleton-block dashboard-skeleton-line-short"/><i className="dashboard-skeleton-block dashboard-skeleton-value"/></div>)}</div><i className="dashboard-skeleton-block dashboard-skeleton-progress"/><div className="dashboard-skeleton-inline"><i className="dashboard-skeleton-block dashboard-skeleton-line-medium"/><i className="dashboard-skeleton-block dashboard-skeleton-line-medium"/></div><i className="dashboard-skeleton-block dashboard-skeleton-note"/><i className="dashboard-skeleton-block dashboard-skeleton-line-short"/></article><article className="dashboard-overview-card dashboard-occupancy-card dashboard-overview-skeleton"><div className="dashboard-overview-heading"><div><i className="dashboard-skeleton-block dashboard-skeleton-line-short"/><i className="dashboard-skeleton-block dashboard-skeleton-subtitle"/></div><i className="dashboard-skeleton-block dashboard-skeleton-link"/></div><div className="dashboard-skeleton-occupancy"><i className="dashboard-skeleton-block dashboard-skeleton-ring"/><span><i className="dashboard-skeleton-block dashboard-skeleton-value"/><i className="dashboard-skeleton-block dashboard-skeleton-line-medium"/><i className="dashboard-skeleton-block dashboard-skeleton-line-medium"/><i className="dashboard-skeleton-block dashboard-skeleton-line-medium"/></span></div><i className="dashboard-skeleton-block dashboard-skeleton-note"/><i className="dashboard-skeleton-block dashboard-skeleton-line-short"/><i className="dashboard-skeleton-block dashboard-skeleton-line-medium"/></article></section>;
}
function DashboardMetricsSkeleton() {
  return <div className="business-metrics dashboard-priority-metrics dashboard-metrics-skeleton" aria-label="Loading dashboard metrics" aria-busy="true">{Array.from({ length: 7 }, (_, index) => <article className="dashboard-metric" key={index}><i className="dashboard-skeleton-block dashboard-skeleton-metric-label"/><i className="dashboard-skeleton-block dashboard-skeleton-metric-value"/><i className="dashboard-skeleton-block dashboard-skeleton-metric-note"/></article>)}</div>;
}
function DashboardGenderSkeleton() {
  return <section className="dashboard-gender-summary dashboard-gender-skeleton" aria-label="Loading accommodation overview" aria-busy="true"><div className="dashboard-skeleton-heading"><i className="dashboard-skeleton-block dashboard-skeleton-line-short"/><i className="dashboard-skeleton-block dashboard-skeleton-subtitle"/><i className="dashboard-skeleton-block dashboard-skeleton-line-medium"/></div><div className="dashboard-skeleton-gender-cards">{Array.from({ length: 2 }, (_, index) => <div className="dashboard-gender-card" key={index}><i className="dashboard-skeleton-block dashboard-skeleton-avatar"/><span><i className="dashboard-skeleton-block dashboard-skeleton-line-short"/><i className="dashboard-skeleton-block dashboard-skeleton-line-medium"/></span><i className="dashboard-skeleton-block dashboard-skeleton-value"/></div>)}</div></section>;
}
function Table({ columns, rows, empty }: { columns: string[]; rows: ReactNode[][]; empty: string }) { const isResidentList = columns[0] === 'Resident' && columns[1] === 'Room / bed' && columns.length === 11; return <div className={`business-table-wrap ${isResidentList ? 'residents-list-table' : ''}`.trim()}>{rows.length ? <table className="business-table"><thead><tr>{columns.map((c) => <th key={c}>{c}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((cell, j) => <td key={j} data-label={columns[j]}>{cell}</td>)}</tr>)}</tbody></table> : <EmptyState title="Nothing to show yet" body={empty} />}</div>; }
function Field({ label, children }: { label: string; children: ReactNode }) { return <label className="business-field"><span>{label}</span>{children}</label>; }
function Submit({ children = 'Save', disabled = false }: { children?: ReactNode; disabled?: boolean }) { return <Button variant="primary" type="submit" disabled={disabled}>{children}</Button>; }
const inputClass = 'business-input';

export function RoomsPage() {
  const { ask, toast } = useFeedback();
  const [searchParams] = useSearchParams(); const selectedPropertyId = searchParams.get('propertyId') ?? ''; const propertyData = useData<{ properties: Json[] }>('/properties'); const propertyOptions = propertyData.data?.properties?.filter((p) => p.active) ?? []; const query = selectedPropertyId ? `?propertyId=${selectedPropertyId}` : ''; const { data, error, refresh } = useData<{ rooms: Json[] }>(`/rooms${query}`); const [show, setShow] = useState(searchParams.get('action') === 'add'); const [editing, setEditing] = useState<Json | null>(null); const [message, setMessage] = useState('');
  async function create(e: FormEvent<HTMLFormElement>) { e.preventDefault(); const f = new FormData(e.currentTarget); try { await api.post('/rooms', { propertyId: f.get('propertyId'), roomNumber: f.get('roomNumber'), roomType: f.get('roomType'), capacity: Number(f.get('capacity')), notes: f.get('notes') }); setMessage('Room created.'); setShow(false); refresh(); } catch (e) { setMessage((e as Error).message); } }
  async function update(e: FormEvent<HTMLFormElement>) { e.preventDefault(); if (!editing) return; const f = new FormData(e.currentTarget); try { await api.put(`/rooms/${editing._id}`, { propertyId: f.get('propertyId'), roomNumber: f.get('roomNumber'), roomType: f.get('roomType'), capacity: Number(f.get('capacity')), bedIds: String(f.get('bedIds')).split(',').map((x) => x.trim()).filter(Boolean), notes: f.get('notes') }); setMessage('Room updated.'); setEditing(null); refresh(); } catch (e) { setMessage((e as Error).message); } }
  async function deactivate(id: string) { const result = await ask({ title: 'Deactivate this room?', description: 'Historical allocations remain available. The room will stop appearing in active inventory.', confirmLabel: 'Deactivate room', destructive: true }); if (!result) return; try { await api.patch(`/rooms/${id}/deactivate`, {}); refresh(); toast('Room deactivated.'); } catch (e) { toast((e as Error).message, 'error'); } }
  const rooms = data?.rooms ?? [];
  return <><PageHeading eyebrow="PROPERTY" title="Rooms & Beds" description="Manage room inventory, bed capacity, and availability." action={<button className="business-primary" onClick={() => { setShow(!show); setEditing(null); }}><Plus size={16} /> Add room</button>} />{message && <Notice tone={message.includes('created') || message.includes('updated') ? 'success' : 'error'}>{message}</Notice>}{show && <form className="business-form" onSubmit={create}><Field label="Property"><select name="propertyId" className={inputClass} defaultValue={selectedPropertyId} required><option value="">Choose a property</option>{propertyOptions.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}</select></Field><Field label="Room number"><input name="roomNumber" className={inputClass} required placeholder="e.g. 101" /></Field><Field label="Room type"><select name="roomType" className={inputClass}><option value="NON_AC">Non-AC</option><option value="AC">AC</option></select></Field><Field label="Bed capacity"><input name="capacity" className={inputClass} type="number" min="1" max="30" defaultValue="2" required /></Field><Field label="Notes"><input name="notes" className={inputClass} maxLength={1000} /></Field><Submit disabled={!propertyOptions.length} /></form>}{editing && <div className="dashboard-modal-backdrop room-edit-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setEditing(null); }}><section className="dashboard-vacancy-modal room-edit-modal" role="dialog" aria-modal="true" aria-labelledby="room-edit-title"><header className="dashboard-vacancy-modal-header"><div><span>ROOM INVENTORY</span><h2 id="room-edit-title">Edit room {editing.roomNumber}</h2><p>Update room details and bed identifiers. Occupied bed restrictions remain enforced.</p></div><button type="button" className="dashboard-modal-close" aria-label="Close edit room dialog" onClick={() => setEditing(null)}><X size={19}/></button></header><div className="dashboard-vacancy-content">{message && <Notice tone="error">{message}</Notice>}<form className="business-form room-edit-form" onSubmit={update}><Field label="Property"><select name="propertyId" className={inputClass} defaultValue={editing.propertyId ?? selectedPropertyId} required>{propertyOptions.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}</select></Field><Field label="Room number"><input name="roomNumber" className={inputClass} defaultValue={editing.roomNumber} required /></Field><Field label="Room type"><select name="roomType" className={inputClass} defaultValue={editing.roomType}><option value="NON_AC">Non-AC</option><option value="AC">AC</option></select></Field><Field label="Bed capacity"><input name="capacity" className={inputClass} type="number" min="1" max="30" defaultValue={editing.capacity} required /></Field><Field label="Bed identifiers (comma separated)"><input name="bedIds" className={inputClass} defaultValue={editing.beds.map((b: Json) => b.bedId).join(', ')} required /></Field><Field label="Notes"><input name="notes" className={inputClass} defaultValue={editing.notes} /></Field><footer className="room-edit-actions"><button type="button" className="business-secondary" onClick={() => setEditing(null)}>Cancel</button><Submit>Save room</Submit></footer></form></div></section></div>}<DataState error={error} loading={!data}><Table columns={['Room', 'Property', 'Type', 'Beds', 'Availability', 'Status', '']} empty="Add your first room to begin tracking occupancy." rows={rooms.map((r) => [<b>{r.roomNumber}</b>, r.propertyName || 'Unassigned', r.roomType === 'AC' ? 'AC' : 'Non-AC', `${r.occupied}/${r.capacity} occupied`, `${r.available} available`, <span className={`business-status ${r.active ? 'status-active' : ''}`}>{r.active ? 'Active' : 'Inactive'}</span>, r.active && <div className="business-actions"><button className="business-link" onClick={() => { setEditing(r); setShow(false); setMessage(''); }}>Edit</button><button className="business-link" onClick={() => deactivate(r._id)}>Deactivate</button></div>])} /></DataState></>;
}

function PropertyResidentsList({ propertyId, rooms, roomsError, roomsLoading, refreshKey, onPaymentSaved }: { propertyId: string; rooms: Json[]; roomsError: string; roomsLoading: boolean; refreshKey: number; onPaymentSaved: () => void }) {
  const [search, setSearch] = useState(''); const [debouncedSearch, setDebouncedSearch] = useState(''); const [rentStatus, setRentStatus] = useState('');
  const [paymentResidentId, setPaymentResidentId] = useState<string | null>(null);
  useEffect(() => { const timer = window.setTimeout(() => setDebouncedSearch(search), 250); return () => window.clearTimeout(timer); }, [search]);
  const params = new URLSearchParams({ propertyId, limit: '100' });
  if (debouncedSearch) params.set('search', debouncedSearch);
  if (rentStatus) params.set('rentStatus', rentStatus);
  const residents = useData<{ residents: Json[]; total: number }>(`/residents?${params}`);
  useEffect(() => { if (refreshKey > 0) residents.refresh(); }, [refreshKey, residents.refresh]);
  const filters = [['', 'All'], ['OVERDUE', 'Overdue'], ['DUE_GRACE', 'Due grace'], ['UPCOMING', 'Upcoming'], ['CLEARED', 'Cleared'], ['NO_BILL', 'No bill']];
  const visibleResidents = residents.data?.residents ?? [];
  const residentsForRoom = (room: Json) => visibleResidents.filter((resident) => {
    const allocationRoom = resident.currentAllocation?.roomId;
    const allocationRoomId = typeof allocationRoom === 'object' ? String(allocationRoom?._id ?? allocationRoom?.id ?? '') : String(allocationRoom ?? '');
    return (allocationRoomId && allocationRoomId === String(room._id)) || String(allocationRoom?.roomNumber ?? '') === String(room.roomNumber);
  });
  return <section id="property-rooms" className="business-panel property-residents-panel property-room-workspace"><div className="property-residents-heading"><div><span className="dashboard-section-kicker">PROPERTY FLOORPLAN</span><h2>Rooms & residents</h2><p>Open a room to see its current residents, bed assignments and rent status.</p></div><span>{residents.data?.total ?? 0} residents · {rooms.length} rooms</span></div><div className="property-resident-tools"><label className="business-search"><Search size={16}/><input aria-label="Search property residents" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search residents" /></label><div className="property-rent-filters" aria-label="Filter residents by rent status">{filters.map(([value, label]) => <button key={value} type="button" className={rentStatus === value ? 'rent-filter-active' : ''} onClick={() => setRentStatus(value)}>{label}</button>)}</div></div><DataState error={residents.error || roomsError} loading={!residents.data || roomsLoading}>{rooms.length ? <div className="property-room-grid">{rooms.map((room) => { const roomResidents = residentsForRoom(room); const activeBeds = (room.beds ?? []).filter((bed: Json) => bed.active !== false); const bedIds: string[] = activeBeds.length ? activeBeds.map((bed: Json) => String(bed.bedId)) : Array.from({ length: Number(room.capacity ?? 0) }, (_, index) => String(index + 1)); const occupiedBedIds = new Set((room.occupiedBeds ?? []).map(String)); return <details className="property-room-card" key={room._id}><summary><span className="property-room-summary-icon"><BedDouble size={18}/></span><span className="property-room-summary-copy"><b>Room {room.roomNumber}</b><small>{room.roomType === 'AC' ? 'Air conditioned' : 'Non-AC'} · {room.active ? 'Active' : 'Inactive'}</small></span><span className="property-room-summary-count"><b>{roomResidents.length}</b><small>residents</small></span><span className="property-room-summary-beds"><b>{room.occupied ?? roomResidents.length}<small> / {room.capacity}</small></b><small>{room.available ?? Math.max(0, Number(room.capacity ?? 0) - roomResidents.length)} beds available</small></span><span className="property-room-chevron"><ArrowRight size={16}/></span></summary><div className="property-room-content"><div className="property-room-bed-list" aria-label={`Beds in room ${room.roomNumber}`}>{bedIds.map((bedId) => { const resident = roomResidents.find((item) => String(item.currentAllocation?.bedId ?? '') === bedId); const occupied = Boolean(resident || occupiedBedIds.has(bedId)); return <span className={`property-room-bed ${occupied ? 'occupied' : 'vacant'}`} key={bedId}><BedDouble size={13}/> Bed {bedId}<small>{occupied ? 'Occupied' : 'Vacant'}</small></span>; })}</div>{roomResidents.length ? <div className="property-room-residents">{roomResidents.map((resident) => { const summary = resident.rentSummary ?? {}; const status = String(summary.status ?? 'NO_BILL'); const unpaid = Number(summary.balancePaise ?? 0) > 0 && status !== 'NO_BILL'; return <article className="property-room-resident" key={resident._id}><div className="property-room-resident-identity"><span>{String(resident.fullName ?? '?').split(/\s+/).slice(0, 2).map((part: string) => part[0]).join('').toUpperCase()}</span><div><Link to={`/residents/${resident._id}`}>{resident.fullName}</Link><small>Bed {resident.currentAllocation?.bedId ?? '—'} · {resident.mobile || resident.phone || 'Contact not added'}</small></div></div><div className="property-room-resident-finance"><span><small>Monthly rent</small><b>{money(resident.currentRentPaise)}</b></span><span><small>Outstanding</small><b>{money(summary.balancePaise ?? 0)}</b></span><span><small>Due date</small><b>{summary.dueAt ? dateText(summary.dueAt) : 'No bill'}</b></span><span><small>Status</small><b className={`rent-state rent-state-${status.toLowerCase()}`}>{status.replaceAll('_', ' ')}</b></span></div><div className="property-room-resident-actions"><button type="button" className="business-primary" onClick={() => setPaymentResidentId(String(resident._id))}>Record payment</button><ReminderLink className="business-ghost" residentId={resident._id} propertyId={propertyId} status={status} kind={unpaid ? 'RENT' : 'BALANCE'} prepare={unpaid || Number(resident.outstandingPaise ?? 0) > 0}/></div></article>; })}</div> : <div className="property-room-empty">{rentStatus || search ? 'No residents in this room match the current search or rent status.' : 'This room is currently vacant.'}</div>}</div></details>; })}</div> : <EmptyState title="No rooms assigned" body="Add or assign rooms to this property to see its room layout." icon={<BedDouble size={20}/>}/>}</DataState>{paymentResidentId !== null && <DashboardActionDialog kind="payment" initialResidentId={paymentResidentId} propertyId={propertyId} onClose={() => setPaymentResidentId(null)} onPaymentSaved={onPaymentSaved}/>}</section>;
}

export function PropertiesPage() {
  const { ask, toast } = useFeedback();
  const { state: authState } = useAuth(); const isSuperAdmin = authState.status === 'authenticated' && authState.user.role === 'SUPER_ADMIN';
  const [searchParams, setSearchParams] = useSearchParams(); const selectedGender = searchParams.get('gender') === 'MALE' || searchParams.get('gender') === 'FEMALE' ? searchParams.get('gender') as 'MALE' | 'FEMALE' : null;
  const { id } = useParams(); const list = useData<{ properties: Json[]; unassignedRooms: number; periodKey: string }>('/properties');
  const allRooms = useData<{ rooms: Json[] }>('/rooms'); const property = list.data?.properties.find((p) => p._id === id);
  const rooms = useData<{ rooms: Json[] }>(id ? `/rooms?propertyId=${id}` : '/rooms?active=true');
  const residents = useData<{ residents: Json[]; total: number }>(id ? `/residents?propertyId=${id}&status=ACTIVE&limit=100` : '/residents?limit=1');
  const [propertyPaymentOpen, setPropertyPaymentOpen] = useState(false); const [propertyResidentRefreshKey, setPropertyResidentRefreshKey] = useState(0);
  const [show, setShow] = useState(false); const [editing, setEditing] = useState<Json | null>(null); const [notice, setNotice] = useState(''); const requestedAction = searchParams.get('action'); useEffect(() => { if (requestedAction !== 'add') return; setShow(true); setSearchParams((current) => { const next = new URLSearchParams(current); next.delete('action'); return next; }, { replace: true }); }, [requestedAction, setSearchParams]);
  useEffect(() => {
    if (!show || !editing) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') { setShow(false); setEditing(null); } };
    window.addEventListener('keydown', onKeyDown);
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener('keydown', onKeyDown); };
  }, [show, editing]);
  async function save(e: FormEvent<HTMLFormElement>) { e.preventDefault(); const f = new FormData(e.currentTarget); const gender = String(f.get('gender') ?? ''); const payload = { name: f.get('name'), ...(gender ? { gender } : {}), address: f.get('address'), contactPhone: f.get('contactPhone'), contactEmail: f.get('contactEmail'), notes: f.get('notes') }; try { if (editing) await api.put(`/properties/${editing._id}`, payload); else await api.post('/properties', payload); setNotice(editing ? 'Property updated.' : 'Property created.'); setEditing(null); setShow(false); list.refresh(); } catch (error) { setNotice((error as Error).message); } }
  async function deactivate(item: Json) { const result = await ask({ title: `Deactivate ${item.name}?`, description: 'Historical records remain. The property must have no active rooms or residents.', confirmLabel: 'Deactivate', destructive: true }); if (!result) return; try { await api.patch(`/properties/${item._id}/deactivate`, {}); list.refresh(); toast('Property deactivated.'); } catch (error) { toast((error as Error).message, 'error'); } }
  async function removeProperty(item: Json) { const result = await ask({ title: `Delete ${item.name}?`, description: 'Rooms and historical resident and financial records will be preserved as unassigned legacy records. Properties with current residents cannot be deleted.', confirmLabel: 'Delete property', destructive: true, fields: [{ name: 'reason', label: 'Reason for deletion', placeholder: 'Required for the audit record', minLength: 5 }] }); if (!result) return; try { const summary = await api.delete<{ preservedRooms: number }>(`/properties/${item._id}`, result); list.refresh(); toast(`Property deleted. ${summary.preservedRooms} room(s) and their history were preserved.`); } catch (error) { toast((error as Error).message, 'error'); } }
  async function assign(e: FormEvent<HTMLFormElement>) { e.preventDefault(); if (!id) return; const f = new FormData(e.currentTarget); try { await api.post(`/properties/${id}/assign-room`, { roomId: f.get('roomId'), reason: f.get('reason') }); setNotice('Legacy room assigned to this property and recorded in the audit log.'); list.refresh(); allRooms.refresh(); rooms.refresh(); } catch (error) { setNotice((error as Error).message); } }
  const genderTotals = {
    MALE: { properties: 0, rooms: 0, residents: 0, totalBeds: 0, occupiedBeds: 0, vacantBeds: 0 },
    FEMALE: { properties: 0, rooms: 0, residents: 0, totalBeds: 0, occupiedBeds: 0, vacantBeds: 0 },
    UNASSIGNED: { properties: 0, rooms: 0, residents: 0, totalBeds: 0, occupiedBeds: 0, vacantBeds: 0 },
  };
  for (const item of list.data?.properties ?? []) {
    const key: keyof typeof genderTotals = item.gender === 'MALE' || item.gender === 'FEMALE' ? item.gender : 'UNASSIGNED';
    genderTotals[key].properties += 1;
    genderTotals[key].rooms += Number(item.totalRooms ?? 0);
    genderTotals[key].residents += Number(item.activeResidents ?? 0);
    genderTotals[key].totalBeds += Number(item.totalBeds ?? 0);
    genderTotals[key].occupiedBeds += Number(item.occupiedBeds ?? 0);
    genderTotals[key].vacantBeds += Number(item.vacantBeds ?? Math.max(0, Number(item.totalBeds ?? 0) - Number(item.occupiedBeds ?? 0)));
  }
  if (id) {
    const propertyRooms = rooms.data?.rooms ?? [];
    const activeRooms = propertyRooms.filter((room) => room.active);
    const totalBeds = activeRooms.reduce((sum, room) => sum + Number(room.capacity ?? 0), 0);
    const occupiedBeds = activeRooms.reduce((sum, room) => sum + Number(room.occupied ?? 0), 0);
    const occupancy = totalBeds ? Math.min(100, Math.round(occupiedBeds / totalBeds * 100)) : 0;
    const finances = property?.financials ?? {};
    const quickActions = <div className="property-quick-actions-secondary"><Link className="business-secondary" to={`/rooms?propertyId=${id}&action=add`}>Add room</Link><Link className="business-secondary" to={`/billing?propertyId=${id}&action=utility`}>Add utility bill</Link><Link className="business-secondary" to={`/messages?propertyId=${id}`}>Due reminders</Link><Link className="business-secondary" to={`/reports?propertyId=${id}`}>Reports</Link></div>;
    return <div className="property-workspace-page">
      <nav className="property-workspace-breadcrumb"><Link to="/">‹ Properties</Link><span><Building2 size={14}/>{property?.address || 'Property workspace'}</span></nav>
      <section className={`property-workspace-hero ${property?.gender === 'FEMALE' ? 'female' : ''}`}>
        <div className="property-workspace-hero-copy"><div className="property-workspace-eyebrow"><span>PROPERTY WORKSPACE</span><b className={`property-workspace-status ${property?.active ? 'active' : 'inactive'}`}>{property?.active ? 'ACTIVE' : 'INACTIVE'}</b></div><h1>{property?.name ?? 'Property'}</h1><p>{property?.address || 'Address not added'}{property?.city ? ` · ${property.city}` : ''}</p><div className="property-workspace-tags"><span><Users size={14}/>{property?.gender === 'FEMALE' ? 'Female residence' : property?.gender === 'MALE' ? 'Male residence' : 'Gender unassigned'}</span><span><Building2 size={14}/>{activeRooms.length} rooms</span></div></div>
        <div className="property-workspace-hero-actions"><a className="business-secondary" href="#property-rooms"><BedDouble size={15}/> Explore rooms</a><button type="button" className="business-primary" onClick={() => setPropertyPaymentOpen(true)}><WalletCards size={15}/> Collect payment</button></div>
      </section>
      {notice && <Notice>{notice}</Notice>}
      <section className="property-workspace-metrics" aria-label="Property occupancy and rent summary">
        <article><span>Residents</span><b>{residents.data?.total ?? '—'}</b><small><Users size={12}/> currently active</small></article>
        <article><span>Beds occupied</span><b>{occupiedBeds}<small> / {totalBeds}</small></b><div className="property-workspace-progress"><i style={{width: `${occupancy}%`}}/></div><small>{occupancy}% occupied</small></article>
        <article className="property-revenue-metric"><span>Collected · {list.data?.periodKey ?? 'Current period'}</span><b>{money(finances.rentCollectedPaise ?? 0)}</b><small>{finances.rentBilledPaise ? `${Math.min(100, Math.round(Number(finances.rentCollectedPaise ?? 0) / Number(finances.rentBilledPaise) * 100))}% of billed rent` : 'Rent received this period'}</small></article>
        <article className="property-overdue-metric"><span>Rent overdue</span><b>{money(finances.overdueRentPaise ?? 0)}</b><small>{finances.overdueResidentCount ?? 0} residents · past due</small></article>
      </section>
      <div className="property-quick-actions-primary"><Link className="business-primary" to={`/residents?propertyId=${id}&action=add`}>Add resident</Link><Link className="business-secondary" to={`/billing?propertyId=${id}`}>Generate rent</Link><details className="property-more-actions"><summary>More actions</summary>{quickActions}</details></div>
      <PropertyResidentsList propertyId={id} rooms={propertyRooms} roomsError={rooms.error} roomsLoading={!rooms.data} refreshKey={propertyResidentRefreshKey} onPaymentSaved={() => { list.refresh(); rooms.refresh(); residents.refresh(); setPropertyResidentRefreshKey((key) => key + 1); }}/>
      {propertyPaymentOpen && <DashboardActionDialog kind="payment" propertyId={id} onClose={() => setPropertyPaymentOpen(false)} onPaymentSaved={() => { list.refresh(); rooms.refresh(); residents.refresh(); setPropertyResidentRefreshKey((key) => key + 1); }}/>}
      {isSuperAdmin && (allRooms.data?.rooms ?? []).some((r) => !r.propertyId) && <section className="business-panel"><h2>Assign existing rooms</h2><p>These rooms have no property reference. Choose the correct property from your records; the app will not infer one.</p><form className="business-form" onSubmit={assign}><Field label="Unassigned room"><SearchableSelect name="roomId" className={inputClass} required placeholder="Search rooms" options={(allRooms.data?.rooms ?? []).filter((r) => !r.propertyId).map((r) => ({ value: r._id, label: `${r.roomNumber} - ${r.propertyName || 'Legacy property'}` }))} /></Field><Field label="Reason / source reviewed"><input name="reason" className={inputClass} minLength={5} maxLength={500} required placeholder="Verified against lease or owner records"/></Field><Submit>Assign room</Submit></form></section>}
    </div>;
  }
  const allProperties = list.data?.properties ?? [];
  const filteredProperties = allProperties.filter((item) => item.gender === selectedGender);
  const propertyForm = <form className="business-form property-edit-form" onSubmit={save}><Field label="Property name"><input className={inputClass} name="name" required minLength={2} defaultValue={editing?.name ?? ''}/></Field><Field label="Property is for"><select className={inputClass} name="gender" defaultValue={editing?.gender ?? selectedGender ?? ''} required={!editing}><option value="">Not assigned yet</option><option value="MALE">Male residents</option><option value="FEMALE">Female residents</option></select></Field><Field label="Address"><input className={inputClass} name="address" defaultValue={editing?.address ?? ''}/></Field><Field label="Contact phone"><input className={inputClass} name="contactPhone" defaultValue={editing?.contactPhone ?? ''}/></Field><Field label="Contact email"><input className={inputClass} name="contactEmail" type="email" defaultValue={editing?.contactEmail ?? ''}/></Field><Field label="Notes"><input className={inputClass} name="notes" defaultValue={editing?.notes ?? ''}/></Field><div className="business-form-actions"><button type="button" className="business-secondary" onClick={() => { setShow(false); setEditing(null); }}>Cancel</button><Submit>{editing ? 'Save property' : 'Create property'}</Submit></div></form>;
  return <>
    <PageHeading eyebrow="OWNER OPERATIONS" title={selectedGender ? `${selectedGender === 'MALE' ? 'Male' : 'Female'} properties` : 'Properties'} description={selectedGender ? `Properties assigned for ${selectedGender.toLowerCase()} residents.` : 'Choose an accommodation type to view its properties.'} action={<div className="business-actions">{selectedGender && <button className="business-secondary" onClick={() => { setSearchParams({}); setShow(false); setEditing(null); }}>Back to properties</button>}{isSuperAdmin && <button className="business-primary" onClick={() => { setEditing(null); setShow(!show); }}><Plus size={16}/> Add property</button>}</div>}/>
    {!selectedGender && <section className="property-gender-overview">
      <div className="property-gender-overview-heading"><h2>Occupancy by property type</h2><p>Active residents and bed capacity across active properties.</p></div>
      <div className="property-gender-overview-grid">{(['MALE', 'FEMALE'] as const).map((gender) => { const totals = genderTotals[gender]; const percent = totals.totalBeds ? Math.min(100, Math.round(totals.occupiedBeds / totals.totalBeds * 100)) : 0; return <Link to={`/properties?gender=${gender}`} className={`property-gender-overview-card ${gender.toLowerCase()}`} key={gender}><h3>{gender === 'MALE' ? 'Male residents' : 'Female residents'}</h3><strong>{totals.residents} active residents</strong><div className="property-gender-facts"><span><small>Active properties</small><b>{totals.properties}</b></span><span><small>Rooms</small><b>{totals.rooms}</b></span><span><small>Vacant beds</small><b>{totals.vacantBeds}</b></span></div><p>{totals.occupiedBeds} / {totals.totalBeds} beds occupied · <b>{percent}% occupancy</b></p><div className="property-gender-progress" role="img" aria-label={`${gender.toLowerCase()} properties are ${percent}% occupied`}><i style={{width: `${percent}%`}}/></div><span className="property-gender-link">View {gender.toLowerCase()} properties <ArrowRight size={14}/></span></Link>; })}</div>
      {(genderTotals.UNASSIGNED.residents || genderTotals.UNASSIGNED.totalBeds) > 0 && <Notice tone="error">Unassigned gender: {genderTotals.UNASSIGNED.residents} active residents · {genderTotals.UNASSIGNED.occupiedBeds}/{genderTotals.UNASSIGNED.totalBeds} beds occupied · {genderTotals.UNASSIGNED.vacantBeds} vacant beds. Assign a gender to these legacy properties to include them in male/female totals.</Notice>}
    </section>}
    {notice && <Notice>{notice}</Notice>}
    {show && isSuperAdmin && (editing ? <div className="dashboard-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) { setShow(false); setEditing(null); } }}><section className="dashboard-vacancy-modal property-edit-modal" role="dialog" aria-modal="true" aria-labelledby="property-edit-title"><header className="dashboard-vacancy-modal-header"><div><span>PROPERTY SETTINGS</span><h2 id="property-edit-title">Edit {editing.name}</h2><p>Update the property details while keeping its rooms and resident records intact.</p></div><button type="button" className="dashboard-modal-close" aria-label="Close edit property" onClick={() => { setShow(false); setEditing(null); }}><X size={19}/></button></header><div className="dashboard-action-content">{propertyForm}</div></section></div> : propertyForm)}
    {selectedGender && <section className="business-panel properties-directory" id="properties-directory">
      <div className="dashboard-panel-heading"><div><span className="dashboard-section-kicker">{selectedGender} PROPERTY PORTFOLIO · {filteredProperties.length} PROPERTIES</span><h2>{selectedGender === 'MALE' ? 'Male properties' : 'Female properties'}</h2><p>Current occupancy, rent collections and overdue balances.</p></div></div>
      <DataState error={list.error} loading={!list.data}>{filteredProperties.length ? <div className="properties-directory-list">{filteredProperties.map((p) => { const finances = p.financials ?? {}; const totalBeds = Number(p.totalBeds ?? 0); const occupiedBeds = Number(p.occupiedBeds ?? 0); const vacantBeds = Number(p.vacantBeds ?? Math.max(0, totalBeds - occupiedBeds)); const occupancy = totalBeds ? Math.min(100, Math.round(occupiedBeds / totalBeds * 100)) : 0; return <article className={`properties-property-card ${p.gender === 'FEMALE' ? 'female' : 'male'}`} key={p._id}>
        <header className="properties-property-header"><span className={`dashboard-property-icon ${p.gender === 'FEMALE' ? 'female' : ''}`}><Building2 size={18}/></span><div className="properties-property-title"><div><Link to={`/properties/${p._id}`}>{p.name}</Link><span className={`property-directory-status ${p.active ? 'active' : 'inactive'}`}>{p.active ? 'ACTIVE' : 'INACTIVE'}</span></div><p>{p.address || 'Address not added'}</p></div><span className={`properties-property-gender ${p.gender === 'FEMALE' ? 'female' : ''}`}>{p.gender === 'FEMALE' ? 'Female residents' : p.gender === 'MALE' ? 'Male residents' : 'Gender unassigned'}</span></header>
        <div className="properties-property-stats"><div><small>Rooms</small><b>{p.totalRooms ?? 0}</b></div><Link className="properties-property-stat-link" to={`/residents?propertyId=${p._id}`} aria-label={`View ${p.activeResidents ?? 0} active residents at ${p.name}`}><small>Active residents</small><b>{p.activeResidents ?? 0}</b></Link><div className="properties-property-bed-stat"><small>Beds occupied</small><b>{occupiedBeds}<small> / {totalBeds}</small></b><i><span style={{width: `${occupancy}%`}}/></i></div><div><small>Vacant beds</small><b>{vacantBeds}</b></div></div>
        <div className="properties-property-finances"><div><small>Rent collected</small><b>{money(finances.rentCollectedPaise ?? 0)}</b></div><div><small>Overdue rent</small><b className="properties-property-overdue-value">{money(finances.overdueRentPaise ?? 0)}</b></div></div>
        <details className="properties-directory-details"><summary>View financial details</summary><div><span>Current rent billed <b>{money(finances.rentBilledPaise ?? 0)}</b></span><span>Rent outstanding <b>{money(finances.totalOutstandingRentPaise ?? finances.rentOutstandingPaise ?? 0)}</b></span><span>Overdue residents <b>{finances.overdueResidentCount ?? 0}</b></span><span>Opening balance outstanding <b>{money(finances.openingBalanceOutstandingPaise ?? 0)}</b></span><span>Utilities outstanding <b>{money(finances.utilityOutstandingPaise ?? 0)}</b></span></div></details>
        <div className="properties-directory-actions"><Link className="business-primary" to={`/properties/${p._id}`}>Open property</Link><Link className="business-secondary property-report-link" to={`/reports?report=residents&propertyId=${p._id}`}><FileText size={14}/> Residents report</Link>{isSuperAdmin && <><Button variant="secondary" className="property-action-button" onClick={() => { setEditing(p); setShow(true); }}>Edit</Button>{p.active && <Button variant="ghost" className="property-action-button" onClick={() => void deactivate(p)}>Deactivate</Button>}<Button variant="destructive" className="property-action-button" onClick={() => void removeProperty(p)}>Delete</Button></>}</div>
      </article>; })}</div> : <EmptyState title={allProperties.length ? 'No properties in this view' : 'Add your first property'} body={allProperties.length ? 'Choose another accommodation filter to see more properties.' : 'Create a property to start organizing rooms, beds and residents.'} icon={<Building2 size={20}/>}/>}</DataState>
      <div className="dashboard-property-footer"><span><Building2 size={14}/> Property figures use the current saved records.</span>{Boolean(list.data?.unassignedRooms) && <span>{list.data?.unassignedRooms} unassigned legacy rooms</span>}</div>
    </section>}
    {Boolean(list.data?.unassignedRooms) && <Notice tone="error">{list.data?.unassignedRooms} existing room(s) still need an admin-reviewed property assignment. Open a property to assign them.</Notice>}
  </>;
}

function ResidentsGrid({ residents, status, propertyId, onRecordPayment }: { residents: Json[]; status: string; propertyId: string; onRecordPayment: (resident: Json) => void }) {
  if (!residents.length) return <EmptyState title="No residents found" body="No residents match these filters. Clear filters or choose another resident group." />;
  return <div className="resident-grid">{residents.map((resident) => <article className="resident-grid-card" key={resident._id}>
    <header><div><h3>{resident.fullName}</h3><p>{resident.currentAllocation?.roomId?.propertyName ?? resident.currentAllocation?.roomId?.propertyId?.name ?? resident.propertyName ?? 'Property not available'} · {resident.mobile} · {resident.gender ? String(resident.gender).toLowerCase() : 'Gender not assigned'}</p></div><span className={`resident-grid-status resident-grid-${status.toLowerCase()}`}>{status === 'INACTIVE' ? 'Checked out' : status === 'NOTICE' ? 'Notice' : 'Active'}</span></header>
    <div className="resident-grid-details"><span>Room / bed<b>{resident.currentAllocation ? `${resident.currentAllocation.roomId?.roomNumber ?? '—'} / ${resident.currentAllocation.bedId}` : '—'}</b></span><span>Monthly rent<b>{money(resident.currentRentPaise)}</b></span><span>Outstanding<b>{money(resident.outstandingPaise)}</b></span></div>
    <div className="resident-grid-rent"><span className={`rent-state rent-state-${String(resident.rentSummary?.status ?? 'NO_BILL').toLowerCase()}`}>{String(resident.rentSummary?.status ?? 'NO_BILL').replaceAll('_', ' ')}</span><span>Due {resident.rentSummary?.dueAt ? dateText(resident.rentSummary.dueAt) : 'No bill'}{resident.rentSummary?.balancePaise > 0 ? ` · ${money(resident.rentSummary.balancePaise)} remaining` : ''}</span></div>
    <footer><Link className="business-secondary" to={`/residents/${resident._id}${status === 'INACTIVE' ? '?summary=1' : ''}`}>{status === 'INACTIVE' ? 'Checkout summary' : 'Open resident'}</Link>{status === 'INACTIVE' ? <Link className="business-primary" to={`/residents/${resident._id}?action=readmit`}>Re-admit</Link> : <><button type="button" className="business-primary" onClick={() => onRecordPayment(resident)}>Record payment</button><ReminderLink residentId={resident._id} propertyId={propertyId} status={resident.rentSummary?.status} periodKey={resident.rentPeriod} className="business-secondary" kind={Number(resident.rentSummary?.balancePaise ?? 0) > 0 ? 'RENT' : 'BALANCE'} prepare={Number(resident.outstandingPaise ?? resident.rentSummary?.balancePaise ?? 0) > 0}/></>}</footer>
  </article>)}</div>;
}

export function ResidentsPage() {
  const [paymentTarget, setPaymentTarget] = useState<Json | null>(null);
  const [searchParams, setSearchParams] = useSearchParams(); const propertyId = searchParams.get('propertyId') ?? ''; const [search, setSearch] = useState(''); const [debouncedSearch, setDebouncedSearch] = useState(''); const [status, setStatus] = useState(searchParams.get('status') || 'ACTIVE'); const [roomType, setRoomType] = useState(''); const [roomFilter, setRoomFilter] = useState(''); const [outstanding, setOutstanding] = useState(''); const [rentStatus, setRentStatus] = useState(searchParams.get('rentStatus') ?? ''); const [page, setPage] = useState(1); const [pageSize, setPageSize] = useState(25); const [sort, setSort] = useState('createdAt'); const [direction, setDirection] = useState('desc'); const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => { try { return localStorage.getItem('aashray-resident-view') === 'list' ? 'list' : 'grid'; } catch { return 'grid'; } }); const [rentPreview, setRentPreview] = useState('Enter rent and billing start details to preview the first charge.'); const [showImport, setShowImport] = useState(false); const [csv, setCsv] = useState(''); const [importPreview, setImportPreview] = useState<Json | null>(null); useEffect(() => { const timer = window.setTimeout(() => setDebouncedSearch(search), 300); return () => window.clearTimeout(timer); }, [search]); const params = new URLSearchParams({ page: String(page), limit: String(pageSize), sort, direction }); if (propertyId) params.set('propertyId', propertyId); if (debouncedSearch) params.set('search', debouncedSearch); if (status) params.set('status', status); if (roomType) params.set('roomType', roomType); if (roomFilter) params.set('roomId', roomFilter); if (outstanding) params.set('outstanding', outstanding); if (rentStatus) params.set('rentStatus', rentStatus); const path = `/residents?${params}`; const { data, error, refresh: refreshResidents } = useData<{ residents: Json[]; pages: number; total: number }>(path); const propertyData = useData<{ properties: Json[] }>('/properties'); const [residentPropertyId, setResidentPropertyId] = useState(propertyId); const propertyOptions = propertyData.data?.properties.filter((p) => p.active) ?? []; const selectedProperty = propertyOptions.find((p) => p._id === residentPropertyId); useEffect(() => { setResidentGender(selectedProperty?.gender ?? ''); }, [residentPropertyId, propertyData.data, selectedProperty?.gender]); const roomData = useData<{ rooms: Json[] }>(`/rooms?active=true${residentPropertyId ? `&propertyId=${residentPropertyId}` : ''}`); const roomFilterData = useData<{ rooms: Json[] }>(`/rooms?active=true${propertyId ? `&propertyId=${propertyId}` : ''}`); const [show, setShow] = useState(false); const requestedAction = searchParams.get('action'); useEffect(() => { if (requestedAction !== 'add') return; setShow(true); setSearchParams((current) => { const next = new URLSearchParams(current); next.delete('action'); return next; }, { replace: true }); }, [requestedAction, setSearchParams]); const [message, setMessage] = useState(''); const [selectedRoom, setSelectedRoom] = useState(''); const [residentGender, setResidentGender] = useState(''); const admissionKey = useRef(crypto.randomUUID()); const navigate = useNavigate();
  useEffect(() => { if (!show) return; const previousOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden'; const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setShow(false); }; window.addEventListener('keydown', onKeyDown); return () => { document.body.style.overflow = previousOverflow; window.removeEventListener('keydown', onKeyDown); }; }, [show]);
  const activeCount = useData<{ total: number }>(`/residents?limit=1&status=ACTIVE${propertyId ? `&propertyId=${propertyId}` : ''}`);
  const noticeCount = useData<{ total: number }>(`/residents?limit=1&status=NOTICE${propertyId ? `&propertyId=${propertyId}` : ''}`);
  const checkedOutCount = useData<{ total: number }>(`/residents?limit=1&status=INACTIVE${propertyId ? `&propertyId=${propertyId}` : ''}`);
  function previewRent(form: HTMLFormElement) { const f = new FormData(form); const admission = String(f.get('admissionDate') ?? ''); const amount = Number(f.get('monthlyRent')); const day = billingDay(admission); const period = billingMonthStart(0).slice(0, 7); const [year, month] = period.split('-').map(Number); if (!admission || amount <= 0 || !day) { setRentPreview('Enter the resident admission date and monthly rent to preview the first charge.'); return; } const lastDay = new Date(year!, month!, 0).getDate(); const due = new Date(year!, month! - 1, Math.min(day, lastDay), 12); setRentPreview(`First charge: ${money(Math.round(amount * 100))} for ${period}, due ${new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' }).format(due)}. Monthly rent is due on admission day ${day}; billing starts this month and does not create earlier bills.`); }
  async function previewImport() { try { setImportPreview(await api.post('/imports/residents/preview', { csv })); } catch (e) { setMessage((e as Error).message); } }
  async function commitImport() { if (!importPreview) return; try { const result = await api.post<Json>('/imports/residents/commit', { csv, previewId: importPreview.previewId }); setMessage(`Import finished: ${result.inserted} inserted, ${result.skipped} skipped, ${result.failed} failed.`); setImportPreview(null); refreshList(); } catch (e) { setMessage((e as Error).message); } }
  function refreshList() { setPage(1); refreshResidents(); }
  async function create(e: FormEvent<HTMLFormElement>) { e.preventDefault(); const f = new FormData(e.currentTarget); const billingStartDate = businessToday(); const admissionDate = String(f.get('admissionDate')); try { const result = await api.post<{ resident: Json }>('/residents', { fullName: f.get('fullName'), mobile: f.get('mobile'), email: f.get('email') || '', address: f.get('address') || '', referenceName: f.get('referenceName') || '', referenceContact: f.get('referenceContact') || '', emergencyContact: f.get('emergencyContact') || '', governmentId: f.get('governmentId') || '', admissionDate, billingStartDate, roomId: f.get('roomId'), bedId: f.get('bedId'), gender: residentGender, monthlyRent: Number(f.get('monthlyRent')), dueDay: billingDay(admissionDate), securityDeposit: Number(f.get('securityDeposit') || 0), depositPaid: Number(f.get('depositPaid') || 0), depositMethod: f.get('depositMethod'), rentPaidNow: Number(f.get('rentPaidNow') || 0), rentPaymentMethod: f.get('rentPaymentMethod'), rentPaymentReference: f.get('rentPaymentReference') || '', rentPaymentNotes: f.get('rentPaymentNotes') || '', notes: f.get('notes') || '', idempotencyKey: admissionKey.current }); navigate(`/residents/${result.resident._id}`); } catch (e) { setMessage((e as Error).message); } }
  const activeRooms = residentPropertyId ? roomData.data?.rooms.filter((r) => r.active && r.available > 0) ?? [] : []; const chosenRoom = activeRooms.find((r) => r._id === selectedRoom) ?? activeRooms[0]; const freeBeds = (chosenRoom?.beds ?? []).filter((b: Json) => b.active && !(chosenRoom?.occupiedBeds ?? []).includes(b.bedId));
  const residentGroups = [{ value: 'ACTIVE', label: 'Active', count: activeCount.data?.total }, { value: 'NOTICE', label: 'Notice', count: noticeCount.data?.total }, { value: 'INACTIVE', label: 'Checked out', count: checkedOutCount.data?.total }];
  function changeView(next: 'grid' | 'list') { setViewMode(next); try { localStorage.setItem('aashray-resident-view', next); } catch { /* Keep the selected view for this session if storage is unavailable. */ } }
  return <div className="residents-page"><PageHeading eyebrow="PROPERTY" title="Residents" description="Resident records, room assignments, and billing history." action={<div className="business-actions"><button className="business-secondary" onClick={() => { setShowImport(!showImport); setShow(false); }}><ArrowDownToLine size={15} /> Import CSV</button><button className="business-primary" onClick={() => { setShow(true); setShowImport(false); }}><Plus size={16} /> Add resident</button></div>} />
    <div className="resident-status-cards" role="tablist" aria-label="Resident groups">{residentGroups.map(({ value, label, count }) => <button type="button" role="tab" aria-selected={status === value} className={`resident-status-card ${status === value ? `resident-status-selected resident-status-${value.toLowerCase()}` : ''}`} key={value} onClick={() => { setPage(1); setStatus(value); setRentStatus(''); }}><span>{label}</span><b>{count ?? '—'}</b><small>View {label.toLowerCase()} residents</small></button>)}</div>    <div className="business-toolbar residents-toolbar"><label className="business-search"><Search size={17} /><input aria-label="Search residents" value={search} onChange={(e) => { setPage(1); setSearch(e.target.value); }} placeholder="Search name, phone, or resident ID" /></label><select className={inputClass} aria-label="Filter by room type" value={roomType} onChange={(e) => { setPage(1); setRoomType(e.target.value); setRoomFilter(''); }}><option value="">All room types</option><option value="AC">AC</option><option value="NON_AC">Non-AC</option></select><SearchableSelect className={inputClass} ariaLabel="Filter by room" value={roomFilter} onChange={(next) => { setPage(1); setRoomFilter(next); }} placeholder="All rooms" options={[{ value: "", label: "All rooms" }, ...(roomFilterData.data?.rooms ?? []).map((r) => ({ value: r._id, label: `${r.propertyName || 'Property'} · Room ${r.roomNumber} · ${r.roomType === 'AC' ? 'AC' : 'Non-AC'}` }))]} /><select className={inputClass} aria-label="Filter by rent payment status" value={rentStatus} onChange={(e) => { setPage(1); setRentStatus(e.target.value); }}><option value="">Any rent status</option><option value="OVERDUE">Rent overdue</option><option value="DUE_GRACE">Due grace</option><option value="UPCOMING">Upcoming</option><option value="CLEARED">Rent cleared</option><option value="NO_BILL">No rent bill</option></select><select className={inputClass} aria-label="Filter by outstanding balance" value={outstanding} onChange={(e) => { setPage(1); setOutstanding(e.target.value); }}><option value="">Any balance</option><option value="true">Has outstanding</option><option value="false">No outstanding</option></select><select className={inputClass} aria-label="Sort residents" value={sort} onChange={(e) => { setPage(1); setSort(e.target.value); }}><option value="createdAt">Recently added</option><option value="name">Name</option><option value="admissionDate">Admission date</option><option value="residentId">Resident ID</option></select><select className={inputClass} aria-label="Sort direction" value={direction} onChange={(e) => { setPage(1); setDirection(e.target.value); }}><option value="desc">Newest / Z“A</option><option value="asc">Oldest / A“Z</option></select><button className="business-secondary" onClick={() => { setSearch(''); setDebouncedSearch(''); setRoomType(''); setRoomFilter(''); setOutstanding(''); setRentStatus(''); setSort('createdAt'); setDirection('desc'); setPage(1); }}>Clear filters</button></div>
    {message && <Notice tone="error">{message}</Notice>}
    {showImport && <section className="business-panel import-panel"><h2>Resident CSV import</h2><p>Download the template, fill one resident per row, then preview. Each successful row creates its initial rent charge atomically; repeated imports of the same file are skipped safely.</p><div className="business-actions"><button className="business-secondary" onClick={() => api.download('/imports/residents/template', 'aashray-resident-import-template.csv').catch((e) => setMessage(e.message))}><ArrowDownToLine size={15} /> Download template</button><input className={inputClass} type="file" accept=".csv,text/csv" onChange={(e) => { const file = e.target.files?.[0]; if (file) void file.text().then(setCsv); setImportPreview(null); }} /></div><Field label="CSV contents"><textarea className={inputClass} rows={5} value={csv} onChange={(e) => { setCsv(e.target.value); setImportPreview(null); }} placeholder="Paste CSV rows or choose a CSV file" /></Field><button className="business-primary" disabled={!csv.trim()} onClick={previewImport}>Preview rows</button>{importPreview && <><p>{importPreview.validCount} valid · {importPreview.errorCount} row errors</p><Table columns={['Row','Resident','Mobile','Room / bed','Monthly rent']} empty="No valid rows to import." rows={(importPreview.rows ?? []).map((r: Json) => [r.row,r.fullName,r.mobile,`${r.roomId} / ${r.bedId}`,money(Math.round(r.monthlyRent * 100))])} />{(importPreview.errors ?? []).length > 0 && <Table columns={['CSV row','Error']} empty="No errors." rows={importPreview.errors.map((e: Json) => [e.row,e.message])} />}<button className="business-primary" disabled={!importPreview.validCount} onClick={commitImport}>Import {importPreview.validCount} valid rows</button></>}</section>}
    {show && <div className="resident-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShow(false); }}><section className="resident-add-modal" role="dialog" aria-modal="true" aria-labelledby="resident-add-title"><header><div><span>NEW RESIDENT</span><h2 id="resident-add-title">Add a resident</h2><p>Resident details, property assignment and initial billing.</p></div><button type="button" className="dashboard-modal-close" aria-label="Close add resident form" onClick={() => setShow(false)}><X size={19}/></button></header><form className="business-form business-form-wide resident-add-form" onChange={(e) => previewRent(e.currentTarget)} onSubmit={create}><Field label="Full name"><input name="fullName" className={inputClass} required minLength={2} /></Field><Field label="Mobile number"><input name="mobile" className={inputClass} required placeholder="+91" /></Field><Field label="Email (optional)"><input name="email" type="email" className={inputClass} /></Field><Field label="Emergency contact"><input name="emergencyContact" className={inputClass} /></Field><Field label="Government ID / reference"><input name="governmentId" className={inputClass} /></Field><Field label="Admission date"><input name="admissionDate" type="date" className={inputClass} required defaultValue={businessToday()} /></Field><Field label="Rent billing starts"><input className={inputClass} value={`Current month (${billingMonthStart(0).slice(0, 7)})`} readOnly /><input name="billingStartDate" type="hidden" value={businessToday()} /><small className="field-help">The first bill is for this month, even when admission was earlier. Its due day follows the admission date each month.</small></Field><Field label="Property"><SearchableSelect className={inputClass} required value={residentPropertyId} onChange={(next) => { setResidentPropertyId(next); setSelectedRoom(''); setResidentGender(propertyOptions.find((p) => p._id === next)?.gender ?? ''); }} placeholder="Search properties" options={[{ value: "", label: "Choose property" }, ...propertyOptions.map((p) => ({ value: p._id, label: p.name, keywords: p.address }))]} /></Field><Field label="Resident gender"><select name="gender" className={inputClass} value={residentGender} onChange={(event) => setResidentGender(event.target.value)} required disabled={Boolean(selectedProperty?.gender)}><option value="">Choose gender</option><option value="MALE">Male</option><option value="FEMALE">Female</option></select><small className="field-help">Must match the selected property.</small></Field><Field label="Room"><SearchableSelect name="roomId" className={inputClass} required value={chosenRoom?._id ?? ''} onChange={setSelectedRoom} placeholder="Search rooms" options={activeRooms.map((r) => ({ value: r._id, label: `${r.roomNumber} - ${r.propertyName || 'Property not set'} - ${r.roomType} - ${r.available} free`, keywords: r.propertyName }))} /></Field><Field label="Bed"><SearchableSelect key={chosenRoom?._id ?? 'no-room'} name="bedId" className={inputClass} required disabled={!freeBeds.length} defaultValue={freeBeds[0]?.bedId ?? ''} placeholder="Search available beds" options={freeBeds.map((b: Json) => ({ value: b.bedId, label: b.bedId }))} /></Field><Field label="Monthly rent (₹)"><input name="monthlyRent" type="number" min="1" step="0.01" className={inputClass} required /></Field><Field label="Security deposit (₹)"><input name="securityDeposit" type="number" min="0" step="0.01" defaultValue="0" className={inputClass} /></Field><Field label="Deposit received now (₹)"><input name="depositPaid" type="number" min="0" step="0.01" defaultValue="0" className={inputClass} /></Field><Field label="Deposit method"><select name="depositMethod" className={inputClass}><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option><option value="OTHER">Other</option></select></Field><Field label="Rent received now (₹)"><input name="rentPaidNow" type="number" min="0" max="10000000" step="0.01" defaultValue="0" className={inputClass} /><small className="field-help">Optional. Enter the full or partial rent amount received against the initial monthly bill.</small></Field><Field label="Rent payment method"><select name="rentPaymentMethod" className={inputClass}><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option><option value="OTHER">Other</option></select></Field><Field label="Rent payment reference"><input name="rentPaymentReference" className={inputClass} maxLength={120} /></Field><Field label="Rent payment notes"><input name="rentPaymentNotes" className={inputClass} maxLength={1000} /></Field><Field label="Notes"><input name="notes" className={inputClass} /></Field><div className="business-form-foot"><span>{rentPreview}</span><div className="business-actions"><button type="button" className="business-secondary" onClick={() => setShow(false)}>Cancel</button><Submit disabled={!chosenRoom || !freeBeds.length} /></div></div></form></section></div>}
    <div className="resident-results-heading"><div><h2>{status === 'INACTIVE' ? 'Checked out residents' : status === 'NOTICE' ? 'Residents in notice' : 'Active residents'}</h2><span>{data?.total ?? 0} records</span></div><div className="resident-view-switch" role="group" aria-label="Resident view"><button type="button" className={viewMode === 'grid' ? 'selected' : ''} aria-pressed={viewMode === 'grid'} onClick={() => changeView('grid')}><LayoutGrid size={16} /> Grid</button><button type="button" className={viewMode === 'list' ? 'selected' : ''} aria-pressed={viewMode === 'list'} onClick={() => changeView('list')}><List size={16} /> List</button></div></div><DataState error={error} loading={!data}>{viewMode === 'grid' ? <ResidentsGrid residents={data?.residents ?? []} status={status} onRecordPayment={setPaymentTarget} propertyId={propertyId} /> : <Table columns={['Resident', 'Room / bed', 'Monthly rent', 'All bills outstanding', 'Rent balance', 'Due date', 'Days past due', 'Rent status', 'Status', 'Admission / departure', 'Actions']} empty={debouncedSearch || status || roomType || roomFilter || outstanding ? 'No residents match these search and filter settings. Clear filters to see all residents.' : 'No residents yet. Add a resident to create their first rent charge and assign a bed.'} rows={(data?.residents ?? []).map((r) => [<button className="business-link" onClick={() => navigate(`/residents/${r._id}`)}><b>{r.fullName}</b><small>{r.currentAllocation?.roomId?.propertyName ?? r.currentAllocation?.roomId?.propertyId?.name ?? r.propertyName ?? "Property not available"} · {r.mobile} · {r.gender ? String(r.gender).toLowerCase() : 'Gender not assigned'}</small></button>, r.currentAllocation ? `${r.currentAllocation.roomId?.roomNumber ?? ''} / ${r.currentAllocation.bedId}` : '—', money(r.currentRentPaise), money(r.outstandingPaise), money(r.rentSummary?.balancePaise ?? 0), r.rentSummary?.dueAt ? dateText(r.rentSummary.dueAt) : "—", r.rentSummary?.daysPastDue ?? 0, <span className={`rent-state rent-state-${String(r.rentSummary?.status ?? "NO_BILL").toLowerCase()}`}>{String(r.rentSummary?.status ?? "NO_BILL").replaceAll("_", " ")}</span>, status === 'INACTIVE' ? 'Checked out' : status === 'NOTICE' ? 'Notice' : 'Active', status === 'NOTICE' ? `Notice until ${dateText(r.expectedDepartureDate)}` : status === 'INACTIVE' ? `Checked out ${dateText(r.effectiveEndDate)}` : dateText(r.admissionDate), <div className="business-actions">{status === 'INACTIVE' ? <><Link className="business-link" to={`/residents/${r._id}?summary=1`}>Checkout summary</Link><Link className="business-link" to={`/residents/${r._id}?action=readmit`}>Re-admit</Link></> : <><button type="button" className="business-link" onClick={() => setPaymentTarget(r)}>Record payment</button><ReminderLink key={r._id} residentId={r._id} propertyId={propertyId} status={r.rentSummary?.status} periodKey={r.rentPeriod} kind={Number(r.rentSummary?.balancePaise ?? 0) > 0 ? 'RENT' : 'BALANCE'} prepare={Number(r.outstandingPaise ?? r.rentSummary?.balancePaise ?? 0) > 0}/></>}</div>])} />}</DataState>{data && <div className="business-pagination"><span>{data.total ? `${(page - 1) * pageSize + 1}“${Math.min(page * pageSize, data.total)} of ${data.total}` : '0 records'}</span><label>Rows <select className={inputClass} value={pageSize} onChange={(e) => { setPage(1); setPageSize(Number(e.target.value)); }}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option><option value={100}>100</option></select></label><button className="business-secondary" disabled={page <= 1} onClick={() => setPage((n) => n - 1)}>Previous</button><span>Page {page} of {Math.max(1, data.pages)}</span><button className="business-secondary" disabled={page >= data.pages} onClick={() => setPage((n) => n + 1)}>Next</button></div>}
    {paymentTarget && <DashboardActionDialog kind="payment" initialResidentId={String(paymentTarget._id)} initialResident={paymentTarget} propertyId={propertyId} onClose={() => setPaymentTarget(null)} onPaymentSaved={refreshList} />}
  </div>;
}

function CheckoutSettlement({ residentId, charges, depositBalancePaise, monthlyRentPaise, dueDay, initialDate, onCancel, onComplete, onError }: { residentId: string; charges: Json[]; depositBalancePaise: number; monthlyRentPaise: number; dueDay: number; initialDate: string; onCancel: () => void; onComplete: () => void; onError: (message: string) => void }) {
  const [effectiveEndDate, setEffectiveEndDate] = useState(initialDate);
  const [reason, setReason] = useState('Resident checkout');
  const [checkoutNotes, setCheckoutNotes] = useState('');
  const [extraDays, setExtraDays] = useState('0');
  const [perDayRate, setPerDayRate] = useState((monthlyRentPaise / 100 / 30).toFixed(2));
  const [finalBillEnabled, setFinalBillEnabled] = useState(false);
  const [finalBillType, setFinalBillType] = useState('Electricity');
  const [finalBillPeriodStart, setFinalBillPeriodStart] = useState(`${billingMonthStart(0).slice(0, 7)}-01`);
  const [finalBillPeriodEnd, setFinalBillPeriodEnd] = useState(monthEndDate(billingMonthStart(0).slice(0, 7)));
  const [finalBillAmount, setFinalBillAmount] = useState('');
  const [finalBillDueDate, setFinalBillDueDate] = useState(businessToday());
  const [finalBillNotes, setFinalBillNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const openCharges = charges.filter((charge) => Number(charge.balancePaise) > 0).sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime() || new Date(a.issuedAt).getTime() - new Date(b.issuedAt).getTime() || String(a._id).localeCompare(String(b._id)));
  const checkoutPeriodKey = rentCycleStartPeriodFor(effectiveEndDate, dueDay);
  const cancelledRentPreview = openCharges.filter((charge) => charge.kind === 'RENT' && String(charge.periodKey) >= checkoutPeriodKey && Number(charge.balancePaise) === Number(charge.amountPaise));
  const cancelledRentIds = new Set(cancelledRentPreview.map((charge) => String(charge._id)));
  const settlementCharges = openCharges.filter((charge) => !cancelledRentIds.has(String(charge._id)));
  const extraDaysCount = Math.max(0, Math.floor(Number(extraDays) || 0));
  const perDayRatePaise = Math.max(0, Math.round((Number(perDayRate) || 0) * 100));
  const extraDaysAmountPaise = extraDaysCount * perDayRatePaise;
  const extraDaysCharge = extraDaysAmountPaise > 0 ? { _id: 'checkout-extra-days', kind: 'CHECKOUT_ADJUSTMENT', periodKey: `CHECKOUT-${effectiveEndDate.slice(0, 7)}`, description: `Extra stay - ${extraDaysCount} days`, dueAt: `${effectiveEndDate}T12:00:00`, issuedAt: new Date().toISOString(), amountPaise: extraDaysAmountPaise, balancePaise: extraDaysAmountPaise } : null;
  const settlementCandidates = [...settlementCharges, ...(extraDaysCharge ? [extraDaysCharge] : [])].sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime() || new Date(a.issuedAt).getTime() - new Date(b.issuedAt).getTime() || String(a._id).localeCompare(String(b._id)));
  let depositAvailablePaise = Math.max(0, depositBalancePaise);
  const automaticOffsets = settlementCandidates.map((charge) => {
    const balancePaise = Math.max(0, Number(charge.balancePaise ?? 0));
    const appliedPaise = Math.min(balancePaise, depositAvailablePaise);
    depositAvailablePaise -= appliedPaise;
    return { charge, balancePaise, appliedPaise };
  });
  const existingAppliedPaise = automaticOffsets.reduce((sum, item) => sum + item.appliedPaise, 0);
  const finalBillAmountPaise = finalBillEnabled ? Math.round(Number(finalBillAmount || 0) * 100) : 0;
  const finalBillAppliedPaise = finalBillEnabled ? Math.min(finalBillAmountPaise, depositAvailablePaise) : 0;
  const appliedPaise = existingAppliedPaise + finalBillAppliedPaise;
  const outstandingBeforeOffsetPaise = automaticOffsets.reduce((sum, item) => sum + item.balancePaise, 0) + finalBillAmountPaise;
  const extraDaysAppliedPaise = automaticOffsets.find((item) => String(item.charge._id) === 'checkout-extra-days')?.appliedPaise ?? 0;
  const amountPayablePaise = Math.max(0, outstandingBeforeOffsetPaise - appliedPaise);
  const refundableDepositPaise = Math.max(0, depositBalancePaise - appliedPaise);
  const refundEligibleAt = businessDatePlusDays(`${effectiveEndDate || businessToday()}T12:00:00+05:30`, 21);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError('');
    if (finalBillEnabled && finalBillAmountPaise <= 0) { setError('Enter a positive amount for the final bill or remove it.'); return; }
    setBusy(true);
    try {
      const finalBills = finalBillEnabled ? [{ utilityType: finalBillType, periodKey: finalBillPeriodStart.slice(0, 7), servicePeriodStart: finalBillPeriodStart, servicePeriodEnd: finalBillPeriodEnd, amountPaise: finalBillAmountPaise, dueAt: `${finalBillDueDate}T12:00:00`, notes: finalBillNotes }] : [];
      await api.post(`/residents/${residentId}/checkout`, { effectiveEndDate: `${effectiveEndDate}T12:00:00`, reason, notes: checkoutNotes.trim(), extraDays: extraDaysCount, perDayRatePaise, finalBills, idempotencyKey: crypto.randomUUID() });
      onComplete();
    } catch (e) { setError((e as Error).message); onError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <div className="checkout-modal-backdrop" role="presentation"><section className="business-panel checkout-settlement checkout-modal" role="dialog" aria-modal="true" aria-labelledby="checkout-modal-title"><div className="checkout-heading"><div><h2 id="checkout-modal-title">Review checkout settlement</h2><p>Outstanding charges are automatically offset against the security deposit, oldest due first. Any remaining amount is payable to Aashray Hospitality.</p></div><button type="button" className="business-secondary" onClick={onCancel}>Cancel</button></div><div className="checkout-balance-summary"><span>Outstanding before offset<b>{money(outstandingBeforeOffsetPaise)}</b></span><span>Deposit held<b>{money(depositBalancePaise)}</b></span><span>Deposit applied automatically<b>{money(appliedPaise)}</b></span><span>Amount to pay Aashray<b>{money(amountPayablePaise)}</b></span></div>{refundableDepositPaise > 0 && <p className="checkout-policy-note">Remaining deposit of {money(refundableDepositPaise)} stays held and becomes eligible for refund from {dateText(refundEligibleAt.toISOString())}, 21 days after checkout.</p>}<form className="business-form checkout-form" onSubmit={submit}><Field label="Checkout date"><input className={inputClass} type="date" value={effectiveEndDate} onChange={(event) => setEffectiveEndDate(event.target.value)} required /></Field><Field label="Checkout reason"><input className={inputClass} value={reason} onChange={(event) => setReason(event.target.value)} minLength={5} maxLength={500} required /></Field><Field label="Checkout note (optional)"><textarea className={inputClass} value={checkoutNotes} onChange={(event) => setCheckoutNotes(event.target.value)} maxLength={1000} rows={3} placeholder="Add details to keep with this checkout summary" /></Field>{cancelledRentPreview.length > 0 && <p className="checkout-final-bill-offset">Unpaid rent for cycle {checkoutPeriodKey} and later cycles will be cancelled: {cancelledRentPreview.map((charge) => `${charge.periodKey} - ${money(charge.balancePaise)}`).join(', ')}</p>}<section className="checkout-final-bill"><h3>Extra stay adjustment</h3><p>Enter extra days and the daily rate. The charge is applied against the held deposit automatically.</p><div className="business-form"><Field label="Extra days"><input className={inputClass} type="number" min="0" max="90" step="1" value={extraDays} onChange={(event) => setExtraDays(event.target.value)} /></Field><Field label="Charge per day (₹)"><input className={inputClass} type="number" min="0" step="0.01" value={perDayRate} onChange={(event) => setPerDayRate(event.target.value)} /></Field></div><p className="checkout-final-bill-offset">Extra stay total: {money(extraDaysAmountPaise)} - estimated deposit offset: {money(extraDaysAppliedPaise)}</p></section><div className="checkout-charges"><h3>Automatic deposit offsets · oldest due first</h3>{automaticOffsets.length ? automaticOffsets.map(({ charge, balancePaise, appliedPaise: offsetPaise }) => <div className="checkout-charge-row" key={charge._id}><span><b>{charge.kind === 'RENT' ? 'Rent' : charge.kind === 'UTILITY' ? 'Utility' : charge.kind === 'CHECKOUT_ADJUSTMENT' ? 'Extra stay' : 'Opening balance'} · {charge.periodKey}</b><small>{charge.description} · due {dateText(charge.dueAt)} · balance {money(balancePaise)}</small></span><strong>Deposit applies {money(offsetPaise)} · due after offset {money(balancePaise - offsetPaise)}</strong></div>) : <p>No outstanding charges currently. Any final closing bill is included below.</p>}{finalBillEnabled && <p className="checkout-final-bill-offset">Final utility bill: {money(finalBillAmountPaise)} · automatic deposit offset: {money(finalBillAppliedPaise)} · due after offset: {money(finalBillAmountPaise - finalBillAppliedPaise)}</p>}</div><div className="checkout-final-bill"><label className="checkout-refund-choice"><input type="checkbox" checked={finalBillEnabled} onChange={(event) => setFinalBillEnabled(event.target.checked)} /> Add a final utility / closing bill</label>{finalBillEnabled && <div className="business-form"><Field label="Bill type"><input className={inputClass} value={finalBillType} onChange={(event) => setFinalBillType(event.target.value)} minLength={2} maxLength={60} required /></Field><Field label="Service period from"><input className={inputClass} type="date" value={finalBillPeriodStart} onChange={(event) => setFinalBillPeriodStart(event.target.value)} required /></Field><Field label="Service period to"><input className={inputClass} type="date" value={finalBillPeriodEnd} onChange={(event) => setFinalBillPeriodEnd(event.target.value)} min={finalBillPeriodStart} required /></Field><Field label="Bill amount (₹)"><input className={inputClass} type="number" min="0.01" step="0.01" value={finalBillAmount} onChange={(event) => setFinalBillAmount(event.target.value)} required /></Field><Field label="Due date"><input className={inputClass} type="date" value={finalBillDueDate} onChange={(event) => setFinalBillDueDate(event.target.value)} required /></Field><Field label="Notes"><input className={inputClass} value={finalBillNotes} onChange={(event) => setFinalBillNotes(event.target.value)} maxLength={500} /></Field></div>}</div>{error && <Notice tone="error">{error}</Notice>}<div className="business-form-actions"><button type="button" className="business-secondary" onClick={onCancel}>Cancel</button><Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving checkout…' : 'Confirm checkout'}</Button></div></form></section></div>;
}

function ReadmitResidentForm({ resident, onCancel, onComplete, onError }: { resident: Json; onCancel: () => void; onComplete: () => void; onError: (message: string) => void }) {
  const properties = useData<{ properties: Json[] }>('/properties');
  const allRooms = useData<{ rooms: Json[] }>('/rooms?active=true');
  const previousAllocation = resident.allocations?.at(-1);
  const previousRoom = allRooms.data?.rooms.find((room) => String(room._id) === String(previousAllocation?.roomId));
  const [propertyId, setPropertyId] = useState('');
  const [roomId, setRoomId] = useState(String(previousAllocation?.roomId ?? ''));
  const [admissionDate, setAdmissionDate] = useState(new Date(resident.admissionDate).toISOString().slice(0, 10));
  const [monthlyRent, setMonthlyRent] = useState(String(Number(resident.rentSchedules?.at(-1)?.monthlyRentPaise ?? 0) / 100));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (!propertyId && previousRoom?.propertyId) setPropertyId(String(previousRoom.propertyId)); }, [propertyId, previousRoom?.propertyId]);
  const rooms = useData<{ rooms: Json[] }>(propertyId ? `/rooms?active=true&propertyId=${propertyId}` : '/rooms?active=true');
  const propertyOptions = properties.data?.properties.filter((property) => property.active) ?? [];
  const availableRooms = rooms.data?.rooms.filter((room) => room.active && Number(room.available) > 0) ?? [];
  const selectedRoom = availableRooms.find((room) => room._id === roomId) ?? null;
  const occupied = new Set((selectedRoom?.occupiedBeds ?? []) as string[]);
  const freeBeds = (selectedRoom?.beds ?? []).filter((bed: Json) => bed.active && !occupied.has(bed.bedId));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      await api.post(`/residents/${resident._id}/readmit`, { propertyId, roomId, bedId: form.get('bedId'), admissionDate: `${admissionDate}T12:00:00`, monthlyRent: Number(monthlyRent), idempotencyKey: crypto.randomUUID() });
      onComplete();
    } catch (e) { setError((e as Error).message); onError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="business-panel readmit-panel"><div className="checkout-heading"><div><h2>Re-admit {resident.fullName}</h2><p>The previous room and original admission date are prefilled. Keeping that date starts a new room allocation today while preserving the original admission record. Previous settlements and financial history remain unchanged.</p></div><button type="button" className="business-secondary" onClick={onCancel}>Cancel</button></div><form className="business-form" onSubmit={submit}><Field label="Property"><SearchableSelect className={inputClass} value={propertyId} onChange={(next) => { setPropertyId(next); setRoomId(''); }} required placeholder="Choose property" options={propertyOptions.map((property) => ({ value: property._id, label: property.name, keywords: property.address }))} /></Field><Field label="Room"><SearchableSelect className={inputClass} value={roomId} onChange={setRoomId} required disabled={!propertyId} placeholder="Choose vacant room" options={availableRooms.map((room) => ({ value: room._id, label: `${room.roomNumber} · ${room.roomType} · ${room.available} vacant`, keywords: room.propertyName }))} /></Field><Field label="Vacant bed"><SearchableSelect name="bedId" key={roomId || 'no-room'} defaultValue={String(previousAllocation?.bedId ?? '')} className={inputClass} required disabled={!freeBeds.length} placeholder="Choose bed" options={freeBeds.map((bed: Json) => ({ value: bed.bedId, label: bed.bedId }))} /></Field><Field label="Admission date"><input className={inputClass} type="date" value={admissionDate} onChange={(event) => setAdmissionDate(event.target.value)} required /></Field><Field label="Monthly rent (₹)"><input className={inputClass} type="number" min="0.01" step="0.01" value={monthlyRent} onChange={(event) => setMonthlyRent(event.target.value)} required /></Field>{error && <Notice tone="error">{error}</Notice>}<div className="business-form-actions"><button type="button" className="business-secondary" onClick={onCancel}>Cancel</button><Button variant="primary" type="submit" disabled={busy || !propertyId || !roomId || !freeBeds.length}>{busy ? 'Saving…' : 'Confirm re-admission'}</Button></div></form></section>;
}

function CheckoutSummaryCard({ checkout, resident, ledger, canRecordRefund, canSendReminder, onUpdated }: { checkout: Json; resident: Json; ledger: Json[]; canRecordRefund: boolean; canSendReminder: boolean; onUpdated: () => void }) {
  const { toast } = useFeedback();
  const [refundOpen, setRefundOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preparedDueReminder, setPreparedDueReminder] = useState<Json | null>(null);
  const refundDeadline = businessDatePlusDays(checkout.checkoutDate, 21);
  const refundEligible = Date.now() >= refundDeadline.getTime();
  const refundableRemainingPaise = Number(checkout.refundableRemainingPaise ?? checkout.depositRetainedPaise ?? 0);
  const settlementDuePaise = Number(checkout.settlementDuePaise ?? checkout.outstandingAfterPaise ?? 0);
  const lines: CheckoutSummaryPdfData['charges'] = [...(checkout.charges ?? []), ...(checkout.finalBills ?? [])].map((charge: Json) => {
    const current = ledger.find((item) => String(item._id) === String(charge.chargeId));
    return {
      description: String(charge.description ?? ''),
      ...(charge.periodKey ? { periodKey: String(charge.periodKey) } : {}),
      ...(charge.servicePeriodStart ? { servicePeriodStart: String(charge.servicePeriodStart) } : {}),
      ...(charge.servicePeriodEnd ? { servicePeriodEnd: String(charge.servicePeriodEnd) } : {}),
      amountPaise: Number(charge.amountPaise ?? 0),
      appliedPaise: Number(charge.appliedPaise ?? 0),
      remainingPaise: Number(charge.remainingPaise ?? 0),
      currentBalancePaise: current ? Number(current.balancePaise) : Number(charge.remainingPaise ?? 0),
    };
  });
  const pdfData: CheckoutSummaryPdfData = {
    checkoutNumber: String(checkout._id), checkoutDate: checkout.checkoutDate, checkedOutAt: checkout.checkedOutAt, reason: checkout.reason, notes: checkout.notes,
    propertyName: checkout.propertyName, roomNumber: checkout.roomNumber, bedId: checkout.bedId,
    outstandingBeforePaise: checkout.outstandingBeforePaise, depositHeldPaise: checkout.depositHeldPaise,
    appliedToChargesPaise: checkout.appliedToChargesPaise, refundedToDatePaise: checkout.refundedToDatePaise ?? checkout.refundedPaise,
    depositRetainedPaise: checkout.depositRetainedPaise, refundableRemainingPaise: checkout.refundableRemainingPaise ?? checkout.depositRetainedPaise,
    settlementDuePaise: checkout.settlementDuePaise ?? checkout.outstandingAfterPaise, settlementStatus: checkout.settlementStatus ?? 'HISTORICAL',
    charges: lines, finalBills: [], cancelledRentCharges: (checkout.cancelledRentCharges ?? []).map((charge: Json) => ({ description: String(charge.description ?? ''), periodKey: String(charge.periodKey), amountPaise: Number(charge.amountPaise ?? 0) })), resident: { fullName: resident.fullName, residentId: resident.residentId, mobile: resident.mobile },
  };
  async function recordRefund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      await api.post(`/residents/${resident._id}/checkouts/${checkout._id}/refund`, { amount: Number(form.get('amount')), paymentMethod: form.get('paymentMethod'), reference: form.get('reference'), reason: form.get('reason'), idempotencyKey: crypto.randomUUID() });
      setRefundOpen(false); toast('Checkout deposit refund recorded in the deposit ledger.'); onUpdated();
    } catch (error) { toast((error as Error).message, 'error'); }
    finally { setBusy(false); }
  }
  async function prepareDueReminder() {
    setBusy(true);
    try {
      const amount = money(settlementDuePaise);
      const customMessage = `Hello ${resident.fullName}, our checkout settlement shows ${amount} still payable to Aashray Hospitality after adjusting your security deposit. Please arrange payment. If you have already paid, please ignore this reminder. Thank you.`;
      const result = await api.post<Json>('/messages/prepare', { residentId: resident._id, messageType: 'CUSTOM', customMessage });
      setPreparedDueReminder(result); toast('Due reminder prepared. Review it, then open WhatsApp to send it.');
    } catch (error) { toast((error as Error).message, 'error'); }
    finally { setBusy(false); }
  }
  function openDueReminder() {
    if (!preparedDueReminder?.whatsappUrl) return;
    window.open(String(preparedDueReminder.whatsappUrl), '_blank', 'noopener,noreferrer');
    const messageId = preparedDueReminder.message?._id;
    if (messageId) void api.post(`/messages/${messageId}/opened`, {}).then(onUpdated).catch(() => undefined);
  }
  async function downloadSummary() { try { await downloadCheckoutSummaryPdf(pdfData); toast('Checkout summary PDF downloaded.'); } catch (error) { toast((error as Error).message, 'error'); } }
  async function printSummary() { try { await printCheckoutSummaryPdf(pdfData); } catch (error) { toast((error as Error).message, 'error'); } }
  return <article className="checkout-record" key={checkout._id}>
    <header><div><span className="checkout-record-kicker">CHECKOUT SETTLEMENT</span><h3>Checked out {dateText(checkout.checkoutDate)}</h3><p>{checkout.propertyName || 'Property'} · Room {checkout.roomNumber || '—'} · Bed {checkout.bedId || '—'}</p></div><span className="checkout-record-saved">Saved {dateText(checkout.checkedOutAt)}</span></header>
    <p className="checkout-record-reason">Reason: {checkout.reason}</p>{checkout.notes && <p className="checkout-record-note"><strong>Note:</strong> {checkout.notes}</p>}{checkout.cancelledRentCharges?.length > 0 && <p className="checkout-policy-note">Cancelled rent cycles: {checkout.cancelledRentCharges.map((charge: Json) => `${charge.periodKey} - ${money(charge.amountPaise)}`).join(", ")}</p>}
    <div className="checkout-balance-summary">
      <span>Outstanding at checkout<b>{money(checkout.outstandingBeforePaise)}</b></span>
      <span>Payable to Aashray now<b>{money(settlementDuePaise)}</b></span>
      <span>Payment status<b className={`checkout-payment-status checkout-payment-${String(checkout.settlementStatus ?? 'HISTORICAL').toLowerCase()}`}>{checkout.settlementStatus === 'PAID' ? 'PAID' : checkout.settlementStatus === 'DUE' ? 'DUE / UNPAID' : checkout.settlementStatus === 'NO_DUE' ? 'NO DUE' : 'HISTORICAL'}</b></span>
      <span>Deposit held<b>{money(checkout.depositHeldPaise)}</b></span>
      <span>Applied to bills<b>{money(checkout.appliedToChargesPaise)}</b></span>
      <span>Refunded to date<b>{money(checkout.refundedToDatePaise ?? checkout.refundedPaise)}</b></span>
      <span>Refundable deposit<b>{money(refundableRemainingPaise)}</b></span>
      <span>Refund available from<b>{dateText(refundDeadline.toISOString())}</b></span>
    </div>
    {checkout.settlementStatus === 'HISTORICAL' && <p className="checkout-policy-note">The saved checkout predates charge level payment tracking, so its current paid status cannot be verified from the ledger.</p>}
    {settlementDuePaise > 0 && <p className="checkout-policy-note checkout-settlement-due">After applying the deposit, {money(settlementDuePaise)} remains payable to Aashray Hospitality. Record the payment when received or prepare a WhatsApp reminder.</p>}
    {refundableRemainingPaise > 0 && <p className="checkout-policy-note">The remaining security deposit stays held until the 21-day checkout period ends. It can be refunded from {dateText(refundDeadline.toISOString())}; recording a refund updates the deposit ledger.</p>}
    <Table columns={['Charge', 'Period', 'Amount at checkout', 'Deposit applied', 'Remaining at checkout', 'Balance now', 'Status']} empty="No outstanding charges at checkout." rows={lines.map((charge: Json) => [charge.description, chargePeriodText(charge), money(charge.amountPaise), money(charge.appliedPaise), money(charge.remainingPaise), money(charge.currentBalancePaise), charge.currentBalancePaise === 0 ? 'PAID' : 'DUE / UNPAID'])} />
    {checkout.linkedRefunds?.length > 0 && <><h4>Deposit refund transactions</h4><Table columns={['Date', 'Amount', 'Method', 'Reference']} empty="No deposit refunds recorded." rows={checkout.linkedRefunds.map((refund: Json) => [dateText(refund.createdAt), money(refund.amountPaise), refund.paymentMethod, refund.reference || '—'])} /></>}
    <div className="checkout-summary-actions"><button type="button" className="business-secondary" onClick={() => void downloadSummary()}><ArrowDownToLine size={15} /> Download summary</button><button type="button" className="business-secondary" onClick={() => void printSummary()}><Printer size={15} /> Print summary</button>{canSendReminder && settlementDuePaise > 0 && <button type="button" className="business-secondary" disabled={busy} onClick={() => void prepareDueReminder()}>{busy ? 'Preparing…' : 'Prepare due reminder'}</button>}{canRecordRefund && refundableRemainingPaise > 0 && (refundEligible ? <button type="button" className="business-primary" onClick={() => setRefundOpen((open) => !open)}>{refundOpen ? 'Close refund form' : 'Record deposit refund'}</button> : <button type="button" className="business-secondary" disabled>Refund available {dateText(refundDeadline.toISOString())}</button>)}</div>
    {preparedDueReminder && <div className="checkout-due-reminder-preview"><p>{preparedDueReminder.message?.message}</p><div className="business-actions"><button type="button" className="business-primary" onClick={openDueReminder}>Open WhatsApp</button><button type="button" className="business-secondary" onClick={() => setPreparedDueReminder(null)}>Close preview</button></div></div>}
    {refundOpen && <form className="business-form checkout-refund-form" onSubmit={(event) => void recordRefund(event)}><Field label="Refund amount (₹)"><input className={inputClass} name="amount" type="number" min="0.01" max={((checkout.refundableRemainingPaise ?? checkout.depositRetainedPaise) / 100).toFixed(2)} step="0.01" defaultValue={((checkout.refundableRemainingPaise ?? checkout.depositRetainedPaise) / 100).toFixed(2)} required /></Field><Field label="Refund method"><select className={inputClass} name="paymentMethod" defaultValue="CASH"><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option><option value="OTHER">Other</option></select></Field><Field label="Reference (optional)"><input className={inputClass} name="reference" maxLength={120} /></Field><Field label="Refund note"><input className={inputClass} name="reason" defaultValue={`Checkout deposit refund for ${resident.fullName}`} minLength={5} maxLength={500} required /></Field><div className="business-form-actions"><Button variant="primary" type="submit" disabled={busy}>{busy ? 'Recording…' : 'Record refund'}</Button></div></form>}
  </article>;
}

function ResidentStatementDialog({ resident, data, onClose }: { resident: Json; data: Json; onClose: () => void }) {
  const dateInput = (value: string | Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
  const [from, setFrom] = useState(dateInput(resident.admissionDate));
  const [to, setTo] = useState(businessToday());
  const [error, setError] = useState('');
  const dateKey = (value: string | Date | undefined) => value ? dateInput(value) : '';
  const statementRows = [
    ...(data.charges ?? []).map((charge: Json) => ({ date: charge.issuedAt ?? charge.createdAt ?? charge.dueAt, entry: 'Charge', account: charge.kind === 'RENT' ? 'Rent' : charge.kind === 'UTILITY' ? 'Utility' : charge.kind === 'CHECKOUT_ADJUSTMENT' ? 'Checkout adjustment' : 'Opening balance', description: charge.description, debitRupees: Number(charge.amountPaise ?? 0) / 100, creditRupees: 0, method: '', reference: '', notes: charge.periodKey ? `Period ${charge.periodKey}` : '' })),
    ...(data.payments ?? []).flatMap((payment: Json) => {
      const allocatedPaise = Number(payment.allocatedPaise ?? 0);
      const unallocatedPaise = Number(payment.unallocatedPaise ?? Math.max(0, Number(payment.amountPaise ?? 0) - allocatedPaise));
      const received = { date: payment.paymentDate, entry: 'Payment received', account: 'Resident payments', description: `Payment received${payment.reversedAt ? ' (later reversed)' : ''}`, debitRupees: 0, creditRupees: Number(payment.amountPaise ?? 0) / 100, method: payment.method ?? '', reference: payment.reference ?? '', notes: [payment.notes, `Allocated ₹${(allocatedPaise / 100).toFixed(2)}`, `Unallocated ₹${(unallocatedPaise / 100).toFixed(2)}`].filter(Boolean).join(' · ') };
      return payment.reversedAt ? [received, { ...received, date: payment.reversedAt, entry: 'Payment reversal', description: `Reversal${payment.reversalReason ? `: ${payment.reversalReason}` : ''}`, debitRupees: Number(payment.amountPaise ?? 0) / 100, creditRupees: 0, notes: payment.reversalReason ?? '' }] : [received];
    }),
    ...(data.deposits ?? []).map((deposit: Json) => ({ date: deposit.createdAt ?? deposit.transactionDate, entry: `Deposit ${String(deposit.kind ?? '').toLowerCase()}`, account: 'Security deposit', description: deposit.reason ?? `Security deposit ${String(deposit.kind ?? '').toLowerCase()}`, debitRupees: ['REFUNDED', 'APPLIED'].includes(deposit.kind) ? Number(deposit.amountPaise ?? 0) / 100 : 0, creditRupees: deposit.kind === 'RECEIVED' ? Number(deposit.amountPaise ?? 0) / 100 : 0, method: deposit.paymentMethod ?? '', reference: deposit.reference ?? '', notes: deposit.notes ?? '' })),
  ].filter((row) => { const day = dateKey(row.date); return day && day >= from && day <= to; }).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  function generateStatement() {
    setError('');
    if (!from || !to || from > to) { setError('Choose a valid date range.'); return; }
    if (statementRows.length > 1000) { setError('This PDF supports up to 1,000 transactions. Narrow the date range and try again.'); return; }
    const printWindow = window.open('about:blank', '_blank');
    if (!printWindow) { setError('Allow pop-ups for this site to generate the statement PDF.'); return; }
    const rows = (statementRows.length ? statementRows : [{ date: '', entry: 'No transactions', account: '', description: 'No transactions found for this date range', debitRupees: 0, creditRupees: 0, method: '', reference: '', notes: '' }]).map((row) => ({ resident: resident.fullName, residentId: resident.residentId, ...row }));
    openReportPrintView('resident-transaction-statement', rows, { from, to }, printWindow);
  }

  return <div className="dashboard-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="dashboard-vacancy-modal resident-record-modal" role="dialog" aria-modal="true" aria-labelledby="resident-statement-title"><header className="dashboard-vacancy-modal-header"><div><span>RESIDENT FINANCES</span><h2 id="resident-statement-title">Transaction statement</h2><p>{resident.fullName} · {resident.residentId}. Select a period to include charges, payments, reversals and deposit movements.</p></div><button type="button" className="dashboard-modal-close" aria-label="Close statement" onClick={onClose}><X size={19}/></button></header><div className="dashboard-action-content"><div className="business-form"><Field label="From"><input className={inputClass} type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} required /></Field><Field label="To"><input className={inputClass} type="date" value={to} min={from || undefined} max={businessToday()} onChange={(event) => setTo(event.target.value)} required /></Field></div><p className="resident-statement-count">{statementRows.length} transaction{statementRows.length === 1 ? '' : 's'} in this period.</p>{error && <Notice tone="error">{error}</Notice>}<div className="business-form-actions"><button type="button" className="business-secondary" onClick={onClose}>Cancel</button><button type="button" className="business-primary" onClick={generateStatement}><FileText size={16}/> Generate PDF statement</button></div></div></section></div>;
}

export function ResidentDetailPage() {
  const { ask, toast } = useFeedback();
  const { state: authState } = useAuth(); const isSuperAdmin = authState.status === 'authenticated' && authState.user.role === 'SUPER_ADMIN';
  const [searchParams] = useSearchParams(); const { id = '' } = useParams(); const navigate = useNavigate(); const { data, error, refresh } = useData<Json>(`/residents/${id}`); const rooms = useData<{ rooms: Json[] }>('/rooms?active=true'); const resident = data?.resident; const currentAllocation = (data?.allocations ?? []).find((allocation: Json) => allocation.active); const [message, setMessage] = useState(''); const [status, setStatus] = useState(searchParams.get('action') === 'checkout' ? 'INACTIVE' : ''); const [departureDate, setDepartureDate] = useState(new Date().toISOString().slice(0,10)); const [editing, setEditing] = useState(false); const [depositOpen, setDepositOpen] = useState(false); const [statementOpen, setStatementOpen] = useState(false); const [migrating, setMigrating] = useState(false); const [checkoutOpen, setCheckoutOpen] = useState(searchParams.get('action') === 'checkout'); const [checkoutSummaryOpen, setCheckoutSummaryOpen] = useState(searchParams.get('summary') === '1'); const [readmitOpen, setReadmitOpen] = useState(searchParams.get('action') === 'readmit');
  useEffect(() => { if (resident) { setStatus(searchParams.get('action') === 'checkout' ? 'INACTIVE' : resident.status); if (resident.status === 'INACTIVE' && data?.checkouts?.length) setCheckoutSummaryOpen(true); } }, [resident?._id, resident?.status, searchParams, data?.checkouts?.length]);
  useEffect(() => {
    if (!editing && !depositOpen && !statementOpen && !migrating) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') { setEditing(false); setDepositOpen(false); setStatementOpen(false); setMigrating(false); } };
    window.addEventListener('keydown', onKeyDown);
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener('keydown', onKeyDown); };
  }, [editing, depositOpen, statementOpen, migrating]);
  const depositBalance = (data?.deposits ?? []).reduce((sum: number, deposit: Json) => sum + (deposit.kind === 'RECEIVED' ? deposit.amountPaise : ['REFUNDED', 'APPLIED'].includes(deposit.kind) ? -deposit.amountPaise : 0), 0);
  const nextDue = (data?.charges ?? []).filter((charge: Json) => charge.balancePaise > 0).sort((a: Json, b: Json) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime())[0];
  async function downloadResidentReceipt(paymentId: string) { try { const result = await api.get<Json>(`/payments/${paymentId}/receipt`); const payment = result.payment; const allocatedPaise = payment.allocations.reduce((sum: number, item: Json) => sum + item.amountPaise, 0); await downloadReceiptPdf({ ...payment, ...result, residentId: payment.residentId, allocatedPaise, unallocatedPaise: payment.amountPaise - allocatedPaise }, amountWords(payment.amountPaise)); toast('Receipt PDF downloaded.'); } catch (error) { toast((error as Error).message, 'error'); } }
  async function changeStatus(e: FormEvent) { e.preventDefault(); if (status === 'INACTIVE') { setCheckoutOpen(true); return; } try { await api.patch(`/residents/${id}/status`, { status, noticeStartDate: status === 'NOTICE' ? new Date().toISOString() : undefined, expectedDepartureDate: status === 'NOTICE' ? `${departureDate}T12:00:00` : undefined, reason: 'Updated from resident record' }); toast('Resident status updated.'); refresh(); } catch (e) { toast((e as Error).message, 'error'); } } async function deleteResident() { const confirmed = await ask({ title: `Permanently delete ${resident?.fullName}?`, description: 'This permanently removes the profile, allocations, charges, payments, deposits, migration data, reminder history and related audit entries. This cannot be undone.', confirmLabel: 'Delete resident', destructive: true, fields: [{ name: 'reason', label: 'Reason for deletion', placeholder: 'Required for the audit record', minLength: 5 }] }); if (!confirmed) return; try { await api.delete(`/residents/${id}`, confirmed); toast('Resident and associated records were deleted.'); navigate('/residents', { replace: true }); } catch (e) { toast((e as Error).message, 'error'); } }
  return <>
    <PageHeading eyebrow="RESIDENT RECORD" title={resident?.fullName ?? 'Resident'} description={resident ? `${resident.residentId} · Admitted ${dateText(resident.admissionDate)}` : 'Resident profile and history'} action={resident ? <div className="business-actions resident-record-header-actions"><button type="button" className="business-secondary resident-record-back" onClick={() => { const historyIndex = window.history.state?.idx; if (typeof historyIndex === 'number' && historyIndex > 0) navigate(-1); else navigate('/residents'); }}><ArrowLeft size={15}/> Back</button><button type="button" className="business-secondary" onClick={() => setStatementOpen(true)}><FileText size={16}/> Statement</button><ReminderLink residentId={id} className="business-secondary" prepare={false} /><button type="button" className="business-secondary" onClick={() => setDepositOpen(true)}><WalletCards size={16}/> Security deposit</button><button type="button" className="business-primary" onClick={() => setEditing(true)}>Edit resident</button>{!data?.migration && <button type="button" className="business-secondary" onClick={() => setMigrating(true)}>Opening balance</button>}{isSuperAdmin && <button type="button" className="business-destructive" onClick={() => void deleteResident()}>Delete resident</button>}</div> : undefined} />
    {error && <Notice tone="error">{error}</Notice>}{message && <Notice>{message}</Notice>}
    {resident && <div className="resident-record-page" data-resident-status={String(resident.status).toLowerCase()}>
      {(resident.status === 'INACTIVE' || Boolean(data?.checkouts?.length)) && <section className="business-panel resident-record-checkout-bar"><div><span className="dashboard-section-kicker">RESIDENT LIFECYCLE</span><h2>{resident.status === 'INACTIVE' ? 'Checked out' : 'Checkout history available'}</h2><p>Checkout summaries and readmission keep prior settlements and financial history intact.</p></div><div className="business-actions"><button type="button" className="business-secondary" onClick={() => { setCheckoutSummaryOpen((open) => !open); setReadmitOpen(false); }}>Checkout summaries ({data?.checkouts?.length ?? 0})</button>{resident.status === 'INACTIVE' && <button type="button" className="business-primary" onClick={() => { setReadmitOpen((open) => !open); setCheckoutSummaryOpen(false); }}>Re-admit resident</button>}</div></section>}
      {readmitOpen && resident.status === 'INACTIVE' && <ReadmitResidentForm resident={resident} onCancel={() => setReadmitOpen(false)} onError={setMessage} onComplete={() => { setReadmitOpen(false); setMessage('Resident re-admitted. Previous financial settlements remain in history.'); refresh(); }} />}
      {checkoutSummaryOpen && <section className="business-panel checkout-history"><div className="resident-record-section-heading"><div><span className="dashboard-section-kicker">SETTLEMENT HISTORY</span><h2>Checkout summaries</h2></div><button type="button" className="business-secondary" onClick={() => setCheckoutSummaryOpen(false)}>Close</button></div>{data?.checkouts?.length ? data.checkouts.map((checkout: Json) => <CheckoutSummaryCard key={checkout._id} checkout={checkout} resident={resident} ledger={data.charges ?? []} canRecordRefund={isSuperAdmin || (authState.status === 'authenticated' && authState.user.permissions.includes('payments:write'))} canSendReminder={isSuperAdmin || (authState.status === 'authenticated' && authState.user.permissions.includes('messages:send'))} onUpdated={refresh} />) : <EmptyState title="No saved checkout summary" body="This resident may have checked out before settlement summaries were introduced." />}</section>}
      <section className="business-panel resident-record-hero"><div className="resident-record-hero-copy"><span className={`resident-record-status resident-record-status-${String(resident.status).toLowerCase()}`}>{resident.status === 'INACTIVE' ? 'Checked out' : resident.status === 'NOTICE' ? 'Notice period' : 'Active resident'}</span><h2>{resident.fullName}</h2><p>{resident.residentId} · {resident.gender ? String(resident.gender).toLowerCase() : 'Gender not assigned'} · {resident.mobile || 'No mobile number'}</p><div className="resident-record-assignment"><span><Building2 size={15}/>{currentAllocation?.roomId?.propertyId?.name ?? currentAllocation?.roomId?.propertyName ?? resident.propertyName ?? 'Property not available'}</span><span><BedDouble size={15}/>Room {currentAllocation?.roomId?.roomNumber ?? resident.currentAllocation?.roomId?.roomNumber ?? '—'} · Bed {currentAllocation?.bedId ?? resident.currentAllocation?.bedId ?? '—'}</span></div></div><div className="resident-record-metrics"><article><span>Monthly rent</span><b>{money(resident.rentSchedules?.at(-1)?.monthlyRentPaise ?? resident.currentRentPaise ?? 0)}</b><small>Current rent schedule</small></article><article><span>Total outstanding</span><b>{money(data.outstandingPaise ?? resident.outstandingPaise ?? 0)}</b><small>Across recorded charges</small></article><article><span>Security deposit held</span><b>{money(data.depositBalancePaise ?? depositBalance)}</b><small>{(data.deposits ?? []).length} ledger entries</small></article><article><span>Next due</span><b>{nextDue ? money(nextDue.balancePaise) : '—'}</b><small>{nextDue ? dateText(nextDue.dueAt) : 'No outstanding charge'}</small></article></div></section>
      <div className="resident-record-columns">
        <section className="business-panel resident-record-section"><div className="resident-record-section-heading"><div><span className="dashboard-section-kicker">PERSONAL INFORMATION</span><h2>Resident details</h2></div><button type="button" className="business-secondary" onClick={() => setEditing(true)}>Edit details</button></div><div className="resident-record-info-grid">{[{ label: 'Mobile', value: resident.mobile }, { label: 'Email', value: resident.email }, { label: 'Emergency contact', value: resident.emergencyContact }, { label: 'Government ID / reference', value: resident.governmentId }, { label: 'Notes', value: resident.notes }].map(({ label, value }) => <div className="resident-record-info" key={label}><span>{label}</span><b>{value || 'Not provided'}</b></div>)}</div><div className="resident-record-stay"><span><small>Actual admission</small><b>{dateText(resident.admissionDate)}</b></span><span><small>Billing started</small><b>{dateText(resident.billingStartDate)}</b></span><span><small>Next rent due</small><b>{nextDue ? dateText(nextDue.dueAt) : 'No outstanding'}</b></span><span><small>Last payment</small><b>{data.payments?.[0] ? `${dateText(data.payments[0].paymentDate)} · ${money(data.payments[0].amountPaise)}` : 'No payment yet'}</b></span></div></section>
        <section className="business-panel resident-record-section resident-record-lifecycle"><div><span className="dashboard-section-kicker">STATUS & STAY</span><h2>Resident status</h2><p>Update status or begin checkout review. Checkout settlement is confirmed separately.</p></div>{resident.status !== 'INACTIVE' && <div className="business-actions resident-status-quick-actions"><button type="button" className="business-secondary" onClick={() => setStatus('NOTICE')}>Set notice period</button><button type="button" className="business-secondary" onClick={() => { setStatus('INACTIVE'); setCheckoutOpen(true); }}>Start checkout</button></div>}<form className="business-inline-form" onSubmit={changeStatus}><select className={inputClass} value={status} onChange={(event) => setStatus(event.target.value)} required><option value="">Current status</option><option value="ACTIVE">Active</option><option value="NOTICE">Notice period</option><option value="INACTIVE">Checked out</option></select>{(status === 'NOTICE' || status === 'INACTIVE') && <input className={inputClass} type="date" value={departureDate} onChange={(event) => setDepartureDate(event.target.value)} aria-label="Expected departure or checkout date" required />}<Submit disabled={!status || status === resident.status}>{status === 'INACTIVE' ? 'Review checkout' : status === resident.status ? 'Current status' : 'Update status'}</Submit></form></section>
      </div>
      <section className="business-panel resident-record-deposit"><div className="resident-record-section-heading"><div><span className="dashboard-section-kicker">DEPOSIT LEDGER</span><h2>Security deposit</h2><p>Received, applied and refunded entries are tracked separately in the ledger.</p></div></div><div className="resident-record-deposit-actions"><div className="resident-record-deposit-summary"><b>{money(data.depositBalancePaise ?? depositBalance)}</b><span>Current held balance</span><small>{(data.deposits ?? []).length} transactions recorded</small></div><button type="button" className="business-primary" onClick={() => setDepositOpen(true)}>Open deposit ledger</button></div></section>
      {data.migration && <section className="business-panel migration-summary"><div className="resident-record-section-heading"><div><span className="dashboard-section-kicker">OPENING POSITION</span><h2>Migration details</h2></div></div><p>Go-live period: {data.migration.periodKey} · Source: {data.migration.source}</p><p>Opening arrears {money(data.migration.openingArrearsPaise)} · Prepaid credit remaining {money(data.migration.creditRemainingPaise)} · Outside settlement {money(data.migration.currentPeriodSettledPaise)} · Deposit held {money(data.migration.securityDepositHeldPaise)}</p><small>{data.migration.description}</small></section>}
      <details className="business-panel resident-record-history" open><summary><span><span className="dashboard-section-kicker">CURRENT LEDGER</span><b>Rent & utility charges</b><small>{(data.charges ?? []).length} recorded charges</small></span><ChevronDown size={18}/></summary><Table columns={['Description', 'Service period', 'Due', 'Amount', 'Paid', 'Balance', 'Rent status', 'Days past due', 'Actions']} empty="No charges recorded." rows={(data.charges ?? []).map((charge: Json) => [charge.description, chargePeriodText(charge), dateText(charge.dueAt), money(charge.amountPaise), money(charge.paidPaise + (charge.externalPaidPaise ?? 0)), money(charge.balancePaise), charge.kind === 'RENT' ? charge.rentStatus : charge.status, charge.kind === 'RENT' ? charge.daysPastDue : '—', Number(charge.balancePaise) > 0 ? <ReminderLink key={charge._id} residentId={id} chargeId={charge._id} kind={charge.kind} status={charge.rentStatus}/> : null])} /></details>
      <details className="business-panel resident-record-history"><summary><span><span className="dashboard-section-kicker">PAYMENT HISTORY</span><b>Payments & receipts</b><small>{(data.payments ?? []).length} payments recorded</small></span><ChevronDown size={18}/></summary><Table columns={['Date', 'Method', 'Amount received', 'Allocated', 'Unallocated', 'Reference', 'Notes', 'Receipt']} empty="No payments recorded." rows={(data.payments ?? []).map((payment: Json) => [dateText(payment.paymentDate), payment.method, money(payment.amountPaise), money(payment.allocatedPaise), money(payment.unallocatedPaise), payment.reference || '—', payment.notes || '—', <button type="button" className="business-link" onClick={() => void downloadResidentReceipt(payment._id)}>Download PDF</button>])} /></details>
      <div className="resident-record-columns"><details className="business-panel resident-record-history"><summary><span><span className="dashboard-section-kicker">ASSIGNMENT HISTORY</span><b>Property, room & bed</b><small>{(data.allocations ?? []).length} allocation records</small></span><ChevronDown size={18}/></summary><Table columns={['Property', 'Room', 'Bed', 'From', 'To']} empty="No allocation history." rows={(data.allocations ?? []).map((allocation: Json) => [allocation.roomId?.propertyId?.name ?? allocation.roomId?.propertyName ?? '—', allocation.roomId?.roomNumber ?? '—', allocation.bedId ?? '—', dateText(allocation.startDate), allocation.endDate ? dateText(allocation.endDate) : 'Current'])} /></details><details className="business-panel resident-record-history"><summary><span><span className="dashboard-section-kicker">RENT HISTORY</span><b>Rent schedules</b><small>{(resident.rentSchedules ?? []).length} schedule versions</small></span><ChevronDown size={18}/></summary><Table columns={['Version', 'Monthly rent', 'Due day', 'Effective from']} empty="No schedule history." rows={(resident.rentSchedules ?? []).map((schedule: Json) => [schedule.version, money(schedule.monthlyRentPaise), schedule.version === resident.rentSchedules?.at(-1)?.version ? billingDay(resident.billingStartDate) : schedule.dueDay, dateText(schedule.effectiveFrom)])} /></details></div>
      <details className="business-panel resident-record-history"><summary><span><span className="dashboard-section-kicker">AUDIT TRAIL</span><b>Change history</b><small>{(data.audit ?? []).length} recorded events</small></span><ChevronDown size={18}/></summary><Table columns={['When', 'Action', 'Reason']} empty="No audit events." rows={(data.audit ?? []).map((audit: Json) => [dateText(audit.createdAt), audit.action, audit.reason || '—'])} /></details>
    </div>}
    {editing && resident && <div className="dashboard-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setEditing(false); }}><section className="dashboard-vacancy-modal resident-record-modal" role="dialog" aria-modal="true" aria-labelledby="resident-edit-title"><header className="dashboard-vacancy-modal-header"><div><span>RESIDENT PROFILE</span><h2 id="resident-edit-title">Edit {resident.fullName}</h2><p>Update contact details, rent schedule and current room assignment.</p></div><button type="button" className="dashboard-modal-close" aria-label="Close edit resident" onClick={() => setEditing(false)}><X size={19}/></button></header><div className="dashboard-action-content"><ResidentEditForm resident={resident} allocations={data.allocations ?? []} rooms={rooms.data?.rooms ?? []} onSaved={(note) => { setMessage(note); setEditing(false); refresh(); }} onError={setMessage} /></div></section></div>}
    {depositOpen && resident && <div className="dashboard-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDepositOpen(false); }}><section className="dashboard-vacancy-modal resident-record-modal" role="dialog" aria-modal="true" aria-labelledby="resident-deposit-title"><header className="dashboard-vacancy-modal-header"><div><span>RESIDENT FINANCES</span><h2 id="resident-deposit-title">Security deposit</h2><p>Current held balance: {money(data.depositBalancePaise ?? depositBalance)}</p></div><button type="button" className="dashboard-modal-close" aria-label="Close security deposit" onClick={() => setDepositOpen(false)}><X size={19}/></button></header><div className="dashboard-action-content"><DepositLedgerPanel resident={resident} deposits={data.deposits ?? []} balancePaise={data.depositBalancePaise ?? depositBalance} onSaved={refresh} onError={setMessage} /></div></section></div>}
    {statementOpen && resident && data && <ResidentStatementDialog resident={resident} data={data} onClose={() => setStatementOpen(false)} />}
    {migrating && resident && <div className="dashboard-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setMigrating(false); }}><section className="dashboard-vacancy-modal resident-record-modal" role="dialog" aria-modal="true" aria-labelledby="resident-migration-title"><header className="dashboard-vacancy-modal-header"><div><span>FINANCIAL SETUP</span><h2 id="resident-migration-title">Opening balance / migration</h2><p>Review the verified opening position before posting it to the ledger.</p></div><button type="button" className="dashboard-modal-close" aria-label="Close opening balance" onClick={() => setMigrating(false)}><X size={19}/></button></header><div className="dashboard-action-content"><ResidentMigrationForm resident={resident} onDone={(note) => { setMessage(note); setMigrating(false); refresh(); }} onError={setMessage} /></div></section></div>}
    {checkoutOpen && resident && <CheckoutSettlement residentId={id} charges={data?.charges ?? []} depositBalancePaise={depositBalance} monthlyRentPaise={Number(resident.rentSchedules?.at(-1)?.monthlyRentPaise ?? 0)} dueDay={Number(resident.rentSchedules?.at(-1)?.dueDay ?? billingDay(resident.admissionDate))} initialDate={departureDate} onCancel={() => setCheckoutOpen(false)} onError={setMessage} onComplete={() => { setCheckoutOpen(false); setStatus('INACTIVE'); toast('Resident checked out and settlement recorded.'); refresh(); }} />}
  </>;
}

function ResidentMigrationForm({ resident, onDone, onError }: { resident: Json; onDone: (message: string) => void; onError: (message: string) => void }) {
  const { ask } = useFeedback();
  const currentMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
  const [goLiveDate, setGoLiveDate] = useState(currentMonth + '-01'); const [preview, setPreview] = useState<Json | null>(null); const [busy, setBusy] = useState(false);
  function getPayload(form: HTMLFormElement) { const f = new FormData(form); return { goLiveDate, monthlyRent: Number(f.get('monthlyRent')), dueDay: billingDay(resident.admissionDate), openingArrears: Number(f.get('openingArrears') || 0), prepaidRent: Number(f.get('prepaidRent') || 0), currentPeriodSettled: Number(f.get('currentPeriodSettled') || 0), securityDepositHeld: Number(f.get('securityDepositHeld') || 0), source: f.get('source'), description: f.get('description'), depositMethod: f.get('depositMethod') }; }
  async function prepare(e: FormEvent<HTMLFormElement>) { e.preventDefault(); setBusy(true); try { setPreview(await api.post<Json>('/residents/' + resident._id + '/migration-preview', getPayload(e.currentTarget))); } catch (error) { onError((error as Error).message); } finally { setBusy(false); } }
  async function confirm(form: HTMLFormElement) { const confirmed = await ask({ title: `Post opening position for ${resident.fullName}?`, description: 'This records verified opening-balance and migration details in the financial ledger.', confirmLabel: 'Post opening position', destructive: true }); if (!confirmed) return; setBusy(true); try { const result = await api.post<Json>('/residents/' + resident._id + '/migration', { ...getPayload(form), confirmed: true }); onDone('Migration recorded for ' + result.periodKey + '; actual admission date remains ' + dateText(result.admissionDatePreserved) + '.'); } catch (error) { onError((error as Error).message); } finally { setBusy(false); } }
  return <form className="business-form business-form-wide" onSubmit={prepare}><div className="migration-intro"><b>Existing resident opening balance</b><span>Actual admission date: {dateText(resident.admissionDate)}. Historic monthly charges and payments are not fabricated.</span></div><Field label="Software go-live date"><input className={inputClass} type="date" value={goLiveDate} onChange={(e) => { setGoLiveDate(e.target.value); setPreview(null); }} required /></Field><Field label="Current agreed monthly rent (₹)"><input className={inputClass} name="monthlyRent" type="number" min="0.01" step="0.01" defaultValue={(resident.rentSchedules?.at(-1)?.monthlyRentPaise ?? 0) / 100} required /></Field><Field label="Monthly rent due day"><input className={inputClass} value={'Admission day ' + billingDay(resident.admissionDate) + ' of each month'} readOnly /></Field><Field label="Verified opening rent arrears (₹)"><input className={inputClass} name="openingArrears" type="number" min="0" step="0.01" defaultValue="0" required /></Field><Field label="Prepaid rent credit (₹)"><input className={inputClass} name="prepaidRent" type="number" min="0" step="0.01" defaultValue="0" required /></Field><Field label="Go-live period already settled outside software (₹)"><input className={inputClass} name="currentPeriodSettled" type="number" min="0" step="0.01" defaultValue="0" required /></Field><Field label="Security deposit currently held (₹)"><input className={inputClass} name="securityDepositHeld" type="number" min="0" step="0.01" defaultValue={(resident.securityDepositPaise ?? 0) / 100} required /></Field><Field label="Deposit verification method"><select className={inputClass} name="depositMethod"><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option><option value="OTHER">Other</option></select></Field><Field label="Source / reference"><input className={inputClass} name="source" required placeholder="Verified ledger, receipt book, etc." /></Field><Field label="Description / cutoff notes"><input className={inputClass} name="description" required placeholder="Position verified as of cutoff date" /></Field><div className="migration-preview-actions"><button className="business-primary" type="submit" disabled={busy}>{busy ? 'Preparing...' : 'Preview opening position'}</button>{preview && <button className="business-primary" type="button" disabled={busy || preview.preview.existingMigration || !preview.preview.depositMatches} onClick={(e) => { if (e.currentTarget.form) void confirm(e.currentTarget.form); }}>Confirm and post</button>}</div>{preview && <div className="migration-preview-result"><b>Review before posting</b><span>{preview.preview.existingMigration ? 'A migration already exists. Duplicate posting is blocked.' : 'Period ' + preview.preview.periodKey + ' · arrears ' + money(preview.preview.openingArrearsPaise) + ' · prepaid ' + money(preview.preview.prepaidRentPaise) + ' · period settled ' + money(preview.preview.currentPeriodSettledPaise)}</span><span>Existing rent charge: {preview.preview.existingPeriodCharge ? money(preview.preview.existingPeriodCharge.amountPaise) : 'none'} · deposit ledger: {money(preview.preview.depositLedgerPaise)} {preview.preview.depositMatches ? '(matches)' : '(reconcile before posting)'}</span><span>Projected opening net: {money(preview.preview.projectedOpeningNetPaise)} · admission retained: {dateText(preview.preview.resident.admissionDate)}</span><Table columns={['Existing charge', 'Period', 'Amount', 'Paid in app', 'Paid outside', 'Balance', 'Description']} empty="No recent charges." rows={(preview.preview.recentCharges ?? []).map((c: Json) => [c.kind, c.periodKey, money(c.amountPaise), money(c.paidPaise), money(c.externalPaidPaise ?? 0), money(Math.max(0, c.amountPaise - c.paidPaise - (c.externalPaidPaise ?? 0))), c.description])} /></div>}</form>;
}
function DepositLedgerPanel({ resident, deposits, balancePaise, onSaved, onError }: { resident: Json; deposits: Json[]; balancePaise: number; onSaved: () => void; onError: (message: string) => void }) {
  const [kind, setKind] = useState('RECEIVED'); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) { e.preventDefault(); const form = e.currentTarget; const f = new FormData(form); setBusy(true); try { await api.post('/deposits', { residentId: resident._id, amount: Number(f.get('amount')), kind, paymentMethod: f.get('paymentMethod'), reference: f.get('reference'), reason: f.get('reason'), idempotencyKey: crypto.randomUUID() }); setNotice('Deposit transaction recorded.'); form.reset(); onSaved(); } catch (error) { onError((error as Error).message); } finally { setBusy(false); } }
  return <section className="business-panel deposit-ledger"><h2>Security deposit ledger · current balance {money(balancePaise)}</h2><form className="business-inline-form" onSubmit={submit}><select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Deposit transaction type"><option value="RECEIVED">Deposit received</option><option value="REFUNDED">Deposit refunded</option></select><input className={inputClass} name="amount" type="number" min="0.01" max={kind === 'REFUNDED' ? balancePaise / 100 : undefined} step="0.01" placeholder="Amount ₹" required aria-label="Deposit amount" /><select className={inputClass} name="paymentMethod" aria-label="Deposit method"><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option><option value="OTHER">Other</option></select><input className={inputClass} name="reference" placeholder="Reference" aria-label="Deposit reference" /><input className={inputClass} name="reason" placeholder="Reason / source" aria-label="Deposit reason" minLength={5} required /><button className="business-primary" type="submit" disabled={busy}>{busy ? 'Saving...' : 'Record deposit'}</button></form>{notice && <Notice>{notice}</Notice>}<Table columns={['Date', 'Entry', 'Amount', 'Method', 'Reference', 'Reason']} empty="No deposit receipts or refunds have been recorded." rows={deposits.map((entry) => [dateText(entry.createdAt), entry.kind, money(entry.amountPaise), entry.paymentMethod, entry.reference || '—', entry.reason || '—'])} /></section>;
}
function ResidentEditForm({ resident, allocations, rooms, onSaved, onError }: { resident: Json; allocations: Json[]; rooms: Json[]; onSaved: (message: string) => void; onError: (message: string) => void }) {
  const { ask } = useFeedback();
  const current = allocations.find((a) => a.active); const schedule = resident.rentSchedules?.at(-1); const properties = useData<{ properties: Json[] }>('/properties'); const currentRoomId = String(current?.roomId?._id ?? current?.roomId ?? ''); const currentRoom = rooms.find((room) => String(room._id) === currentRoomId); const initialPropertyId = String(current?.roomId?.propertyId?._id ?? current?.roomId?.propertyId ?? currentRoom?.propertyId ?? ''); const [propertyId, setPropertyId] = useState(initialPropertyId); const [roomId, setRoomId] = useState(currentRoomId); const [bedId, setBedId] = useState(String(current?.bedId ?? '')); const [gender, setGender] = useState(String(resident.gender ?? '')); const propertyOptions = properties.data?.properties.filter((property) => property.active) ?? []; const selectedProperty = propertyOptions.find((property) => String(property._id) === propertyId);
  const [busy, setBusy] = useState(false);
  const propertyRooms = useData<{ rooms: Json[] }>(propertyId ? `/rooms?active=true&propertyId=${encodeURIComponent(propertyId)}` : '', Boolean(propertyId));
  const roomOptions = (propertyRooms.data?.rooms ?? []).filter((room) => room.active && (Number(room.available) > 0 || String(room._id) === currentRoomId));
  const selectedRoom = roomOptions.find((room) => String(room._id) === roomId);
  const occupiedBeds = new Set((selectedRoom?.occupiedBeds ?? []) as string[]);
  const availableBeds = (selectedRoom?.beds ?? []).filter((bed: Json) => bed.active && (!occupiedBeds.has(bed.bedId) || (String(selectedRoom?._id) === currentRoomId && bed.bedId === current?.bedId)));
  useEffect(() => { if (!propertyId && initialPropertyId) setPropertyId(initialPropertyId); }, [initialPropertyId, propertyId]);
  useEffect(() => { if (!availableBeds.some((bed: Json) => bed.bedId === bedId)) setBedId(availableBeds[0]?.bedId ?? ''); }, [bedId, roomId, propertyRooms.data]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget); setBusy(true);
    const assignmentChanged = propertyId !== initialPropertyId || roomId !== currentRoomId || bedId !== String(current?.bedId ?? '');
    let transferReason = '';
    if (assignmentChanged) {
      const destination = `${selectedProperty?.name ?? 'Selected property'} / Room ${selectedRoom?.roomNumber ?? '—'} / Bed ${bedId}`;
      const previous = `${propertyOptions.find((property) => String(property._id) === initialPropertyId)?.name ?? 'Current property'} / Room ${currentRoom?.roomNumber ?? '—'} / Bed ${current?.bedId ?? '—'}`;
      const confirmation = await ask({ title: 'Confirm assignment change', description: `Move ${resident.fullName} from ${previous} to ${destination}? Their existing charges, payments, deposit and receipts will stay as recorded.`, confirmLabel: 'Confirm transfer', fields: [{ name: 'reason', label: 'Reason (optional)', placeholder: 'Optional note for the history', required: false }] });
      if (!confirmation) { setBusy(false); return; }
      transferReason = confirmation.reason ?? '';
    }
    try {
      await api.put(`/residents/${resident._id}`, { fullName: f.get('fullName'), mobile: f.get('mobile'), email: f.get('email') || '', address: f.get('address') || '', referenceName: f.get('referenceName') || '', referenceContact: f.get('referenceContact') || '', emergencyContact: f.get('emergencyContact') || '', governmentId: f.get('governmentId') || '', gender: String(f.get('gender') || '') || undefined, notes: f.get('notes') || '', monthlyRent: Number(f.get('monthlyRent')), dueDay: billingDay(resident.admissionDate), effectiveFrom: f.get('effectiveFrom') });
      if (assignmentChanged) await api.post(`/residents/${resident._id}/transfers`, { propertyId, roomId, bedId, reason: transferReason });
      onSaved(assignmentChanged ? 'Resident assignment changed. The transfer was added to history; financial records were left unchanged.' : 'Resident updated. Historical charges were preserved.');
    } catch (error) { onError((error as Error).message); } finally { setBusy(false); }
  }
  return <form className="business-form" onSubmit={submit}>
    <Field label="Property"><SearchableSelect className={inputClass} value={propertyId} onChange={(next) => { setPropertyId(next); setRoomId(''); setBedId(''); }} required placeholder="Choose property" options={[{ value: '', label: 'Choose property' }, ...propertyOptions.map((property) => ({ value: String(property._id), label: `${property.name}${property.gender ? ` · ${String(property.gender).toLowerCase()}` : ''}`, keywords: property.address }))]} /></Field>
    <Field label="Full name"><input className={inputClass} name="fullName" defaultValue={resident.fullName} required /></Field>
    <Field label="Mobile"><input className={inputClass} name="mobile" defaultValue={resident.mobile} required /></Field>
    <Field label="Email"><input className={inputClass} name="email" type="email" defaultValue={resident.email} /></Field><Field label="Address"><input className={inputClass} name="address" maxLength={500} defaultValue={resident.address ?? ''} /></Field><Field label="Reference name"><input className={inputClass} name="referenceName" maxLength={140} defaultValue={resident.referenceName ?? ''} /></Field><Field label="Reference contact"><input className={inputClass} name="referenceContact" maxLength={120} defaultValue={resident.referenceContact ?? ''} /></Field>
    <Field label="Emergency contact"><input className={inputClass} name="emergencyContact" defaultValue={resident.emergencyContact} /></Field>
    <Field label="Government ID / reference"><input className={inputClass} name="governmentId" defaultValue={resident.governmentId} /></Field>
    <Field label="Resident gender"><select className={inputClass} name="gender" value={gender} onChange={(event) => setGender(event.target.value)}><option value="">Not assigned yet</option><option value="MALE">Male</option><option value="FEMALE">Female</option></select><small className="field-help">Changing a property does not change the resident gender. The chosen property must match it.</small></Field>
    <Field label="Monthly rent (₹)"><input className={inputClass} name="monthlyRent" type="number" min="1" step="0.01" defaultValue={(schedule?.monthlyRentPaise ?? 0) / 100} required /></Field>
    <Field label="Monthly rent due day"><input className={inputClass} value={`Day ${billingDay(resident.admissionDate)} of each month, from admission date`} readOnly /></Field>
    <Field label="Effective date"><input className={inputClass} name="effectiveFrom" type="date" defaultValue={nextBillingDate()} required /></Field>
    <Field label="Room"><SearchableSelect name="roomId" className={inputClass} value={roomId} onChange={(next) => { setRoomId(next); const room = roomOptions.find((item) => String(item._id) === next); const occupied = new Set((room?.occupiedBeds ?? []) as string[]); const beds = (room?.beds ?? []).filter((bed: Json) => bed.active && (!occupied.has(bed.bedId) || (String(room?._id) === currentRoomId && bed.bedId === current?.bedId))); setBedId(beds[0]?.bedId ?? ''); }} required disabled={!propertyId} placeholder={propertyRooms.data ? 'Choose room' : 'Choose a property first'} options={[{ value: '', label: 'Choose room' }, ...roomOptions.map((room) => ({ value: String(room._id), label: `${room.roomNumber} · ${room.roomType} · ${room.available} vacant`, keywords: room.propertyName }))]} /></Field>
    <Field label="Bed"><SearchableSelect name="bedId" className={inputClass} value={bedId} onChange={setBedId} required disabled={!roomId || !availableBeds.length} placeholder="Choose available bed" options={[{ value: '', label: 'Choose bed' }, ...availableBeds.map((bed: Json) => ({ value: bed.bedId, label: bed.bedId }))]} /><small className="field-help">Occupied: {[...occupiedBeds].filter((bed) => !(String(selectedRoom?._id) === currentRoomId && bed === current?.bedId)).join(', ') || 'none'} · Available: {availableBeds.filter((bed: Json) => !(String(selectedRoom?._id) === currentRoomId && bed.bedId === current?.bedId)).map((bed: Json) => bed.bedId).join(', ') || 'none'}{String(selectedRoom?._id) === currentRoomId ? ` · Your current bed is ${current?.bedId}` : ''}</small></Field>
    <Field label="Notes"><input className={inputClass} name="notes" defaultValue={resident.notes} /></Field>
    <p className="field-help">Current assignment: {propertyOptions.find((property) => String(property._id) === initialPropertyId)?.name ?? 'Property unavailable'} · Room {currentRoom?.roomNumber ?? '—'} · Bed {current?.bedId ?? '—'}. A changed assignment is confirmed separately and appears in resident history; existing financial records are not changed.</p>
    <Submit disabled={!propertyId || !roomId || !bedId || busy}>{busy ? 'Saving…' : 'Save resident'}</Submit>
  </form>;
}

export function BillingPage() {
  const { ask, toast } = useFeedback();
  const { state: authState } = useAuth();
  const canWritePayments = authState.status === 'authenticated' && (authState.user.role === 'SUPER_ADMIN' || authState.user.permissions.includes('payments:write'));
  const [paymentCharge, setPaymentCharge] = useState<Json | null>(null);
  const [searchParams, setSearchParams] = useSearchParams(); const propertyId = searchParams.get('propertyId') ?? ''; const [kindFilter, setKindFilter] = useState(searchParams.get('kind') ?? ''); const [outstandingOnly, setOutstandingOnly] = useState(searchParams.get('outstanding') === 'true'); const [statusFilter, setStatusFilter] = useState(searchParams.get('status') ?? ''); const [rentStatusFilter, setRentStatusFilter] = useState(searchParams.get('rentStatus') ?? ''); const [periodFilter, setPeriodFilter] = useState(searchParams.get('period') ?? ''); const beforePeriod = searchParams.get('beforePeriod') ?? ''; const [residentFilter, setResidentFilter] = useState(''); const [fromDate, setFromDate] = useState(''); const [toDate, setToDate] = useState(''); const [page, setPage] = useState(1); const [limit, setLimit] = useState(25); const q = new URLSearchParams({ page: String(page), limit: String(limit) }); if (propertyId) q.set('propertyId', propertyId); if (kindFilter) q.set('kind', kindFilter); if (outstandingOnly) q.set('outstanding', 'true'); if (statusFilter && kindFilter !== 'RENT') q.set('status', statusFilter); if (rentStatusFilter && kindFilter === 'RENT') q.set('rentStatus', rentStatusFilter); if (periodFilter) q.set('period', periodFilter); if (beforePeriod) q.set('beforePeriod', beforePeriod); if (residentFilter) q.set('residentId', residentFilter); if (fromDate) q.set('from', fromDate); if (toDate) q.set('to', toDate); const { data, error, refresh } = useData<{ charges: Json[]; total: number; pages: number }>(`/charges?${q}`, true, { keepDataOnRefresh: true }); const [notice, setNotice] = useState(''); const [showUtility, setShowUtility] = useState(false); const requestedAction = searchParams.get('action'); useEffect(() => { if (requestedAction !== 'utility') return; setShowUtility(true); setSearchParams((current) => { const next = new URLSearchParams(current); next.delete('action'); return next; }, { replace: true }); }, [requestedAction, setSearchParams]); const [period, setPeriod] = useState(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0,7)); const [billingPreview, setBillingPreview] = useState<Json | null>(null);
  useEffect(() => { if (data && page > Math.max(1, data.pages)) setPage(Math.max(1, data.pages)); }, [data, page]);
  async function previewBilling() { try { setBillingPreview(await api.post<Json>('/billing/preview', { periodKey: period, ...(propertyId ? { propertyId } : {}) })); } catch (e) { setNotice((e as Error).message); } }
  async function generate() { if (!billingPreview) return; const confirmed = await ask({ title: `Generate ${billingPreview.summary.newChargesToCreate} rent charges?`, description: `Billing period ${period}. Existing charges will be skipped.`, confirmLabel: 'Create rent charges', destructive: true }); if (!confirmed) return; try { const result = await api.post<{ created: number; skipped: number; createdPaise: number }>('/billing/generate', { periodKey: period, ...(propertyId ? { propertyId } : {}), confirmed: true }); toast(`Created ${result.created} charge(s) for ${money(result.createdPaise)}; skipped ${result.skipped}.`); setBillingPreview(null); refresh(); } catch (e) { toast((e as Error).message, 'error'); } }
  async function addUtility(e: FormEvent<HTMLFormElement>) { e.preventDefault(); const f = new FormData(e.currentTarget); const servicePeriodStart = String(f.get('servicePeriodStart')); const servicePeriodEnd = String(f.get('servicePeriodEnd')); if (servicePeriodStart > servicePeriodEnd) { setNotice('The service period end date must be on or after the start date.'); return; } try { await api.post('/utilities', { residentId: f.get('residentId'), ...(propertyId ? { propertyId } : {}), utilityType: f.get('utilityType'), periodKey: servicePeriodStart.slice(0, 7), servicePeriodStart, servicePeriodEnd, amount: Number(f.get('amount')), issuedAt: f.get('issuedAt'), dueAt: f.get('dueAt'), notes: f.get('notes'), idempotencyKey: crypto.randomUUID() }); setNotice('Utility charge created.'); setShowUtility(false); refresh(); } catch (e) { setNotice((e as Error).message); } }
  async function adjust(c: Json) { const values = await ask({ title: 'Adjust this charge?', description: `Current amount: ${money(c.amountPaise)}. Enter any new total (including whole rupees or paise). The change will be recorded in the audit history.`, confirmLabel: 'Save adjustment', destructive: true, fields: [{ name: 'amount', label: 'New total charge amount (₹)', type: 'number', initialValue: (c.amountPaise / 100).toFixed(2), min: 0.01, step: 0.01 }, { name: 'reason', label: 'Reason for adjustment', minLength: 5 }] }); if (!values) return; try { await api.patch(`/charges/${c._id}/adjust`, { amount: Number(values.amount), reason: values.reason }); toast('Charge adjusted with an audit record.'); refresh(); } catch (e) { toast((e as Error).message, 'error'); } }
  return <><PageHeading eyebrow="FINANCE" title="Rent & Billing" description="Rent schedules, issued charges, utilities, and outstanding balances." action={<div className="business-actions"><button className="business-secondary" onClick={() => api.download(`/charges?${q}&format=csv`, 'aashray-charges.csv').catch((e) => setNotice(e.message))}><ArrowDownToLine size={15} /> Export CSV</button><button className="business-primary" onClick={() => setShowUtility(!showUtility)}><Plus size={15} /> Utility bill</button></div>} />
    <section className="business-panel billing-generation"><h2>Generate monthly rent</h2><p>Select a billing period and review eligible residents before creating any charges.</p><div className="business-toolbar"><label className="business-field compact-field">Billing month<input className={inputClass} type="month" value={period} onChange={(e) => { setPeriod(e.target.value); setBillingPreview(null); }} /></label><button className="business-primary" onClick={previewBilling}>Preview charges</button>{billingPreview && billingPreview.summary.newChargesToCreate > 0 && <button className="business-primary" onClick={generate}>Confirm and create {billingPreview.summary.newChargesToCreate} charges</button>}</div>{billingPreview && <><div className="business-summary-grid billing-summary"><section><span>Eligible</span><b>{billingPreview.summary.eligibleResidents}</b></section><section><span>New charges</span><b>{billingPreview.summary.newChargesToCreate}</b></section><section><span>Already billed</span><b>{billingPreview.summary.existingChargesToSkip}</b></section><section><span>Excluded</span><b>{billingPreview.summary.residentsExcluded}</b></section><section><span>Proposed total</span><b>{money(billingPreview.summary.totalAmountProposedPaise)}</b></section></div><Table columns={['Resident', 'ID', 'Room / bed', 'Schedule', 'Amount', 'Period', 'Due date', 'Result']} empty="No residents found." rows={(billingPreview.candidates ?? []).map((c: Json) => [c.fullName, c.residentId, `${c.roomNumber || '—'} / ${c.bedId || '—'}`, c.scheduleVersion ? `v${c.scheduleVersion}` : '—', money(c.proposedPaise), c.periodKey, dateText(c.dueAt), c.existing ? 'Already charged' : c.eligible ? 'Eligible' : c.exclusionReason])} /></>}</section>
    <section className="business-panel billing-filters"><h2>Charge ledger</h2><div className="business-toolbar"><select className={inputClass} value={kindFilter} onChange={(e) => { setPage(1); setKindFilter(e.target.value); }}><option value="">All charge types</option><option value="RENT">Rent</option><option value="UTILITY">Utilities</option><option value="OPENING_BALANCE">Opening balance</option></select><label className="business-field">Balance<select className={inputClass} aria-label="Outstanding charges only" value={outstandingOnly ? 'true' : ''} onChange={(e) => { setPage(1); setOutstandingOnly(e.target.value === 'true'); }}><option value="">All balances</option><option value="true">Outstanding only</option></select></label>{kindFilter === "RENT" ? <select className={inputClass} aria-label="Rent payment status" value={rentStatusFilter} onChange={(e) => { setPage(1); setRentStatusFilter(e.target.value); }}><option value="">All rent states</option><option value="UPCOMING">Upcoming</option><option value="DUE_GRACE">Due grace</option><option value="OVERDUE">Overdue</option><option value="CLEARED">Cleared</option></select> : <select className={inputClass} value={statusFilter} onChange={(e) => { setPage(1); setStatusFilter(e.target.value); }}><option value="">All statuses</option><option value="PENDING">Pending</option><option value="OVERDUE">Overdue</option><option value="PARTIAL">Partial</option><option value="PAID">Paid</option></select>}<input className={inputClass} type="month" value={periodFilter} onChange={(e) => { setPage(1); setPeriodFilter(e.target.value); }} aria-label="Filter by period" /><ResidentSearchSelect className={inputClass} value={residentFilter} onChange={(next) => { setPage(1); setResidentFilter(next); }} propertyId={propertyId} placeholder="All residents" /><label className="business-field">Due from<input className={inputClass} type="date" value={fromDate} onChange={(e) => { setPage(1); setFromDate(e.target.value); }} /></label><label className="business-field">Due to<input className={inputClass} type="date" value={toDate} onChange={(e) => { setPage(1); setToDate(e.target.value); }} /></label></div></section>{notice && <Notice tone={notice.includes('Created') || notice.includes('created') || notice.includes('adjusted') ? 'success' : 'error'}>{notice}</Notice>}
    {showUtility && <form className="business-form" onSubmit={addUtility}><Field label="Resident"><ResidentSearchSelect className={inputClass} name="residentId" required propertyId={propertyId} placeholder="Search residents" /></Field><Field label="Utility"><select className={inputClass} name="utilityType"><option>ELECTRICITY</option><option>AC</option><option>OTHER</option></select></Field><Field label="Service period from"><input className={inputClass} name="servicePeriodStart" type="date" required defaultValue={`${period}-01`} /></Field><Field label="Service period to"><input className={inputClass} name="servicePeriodEnd" type="date" required defaultValue={monthEndDate(period)} min={`${period}-01`} /></Field><Field label="Amount (₹)"><input className={inputClass} name="amount" type="number" min="0.01" step="0.01" required /></Field><Field label="Issue date"><input className={inputClass} name="issuedAt" type="date" required defaultValue={new Date().toISOString().slice(0,10)} /></Field><Field label="Due date"><input className={inputClass} name="dueAt" type="date" required /></Field><Field label="Notes"><input className={inputClass} name="notes" /></Field><Submit>Create charge</Submit></form>}
    <DataState error={error} loading={!data}><Table columns={['Resident', 'Charge', 'Service period', 'Due date', 'Amount', 'Paid', 'Balance', 'Payment history', 'Status', '']} empty="No charges match these filters." rows={(data?.charges ?? []).map((c) => [<>{c.residentId?.fullName}<small>{c.residentId?.propertyName || ''}</small></>, c.description, chargePeriodText(c), dateText(c.dueAt), money(c.amountPaise), money(c.paidPaise + (c.externalPaidPaise ?? 0)), money(c.balancePaise), c.paymentHistory?.length ? c.paymentHistory.map((p: Json) => dateText(p.paymentDate) + ' · ' + p.method + ' · ' + money(p.allocatedPaise) + (p.reference ? ' · ' + p.reference : '') + ' · ' + p.allocationStatus).join('; ') : 'No recorded payment', <span className="business-status">{c.rentStatus ?? c.status}</span>, <div className="business-actions billing-row-actions">{canWritePayments && c.residentId?._id && Number(c.balancePaise) > 0 && <button type="button" className="business-link" onClick={() => setPaymentCharge(c)}>Record payment</button>}{Number(c.balancePaise) > 0 && <ReminderLink key={c._id} residentId={c.residentId?._id} propertyId={propertyId} status={c.rentStatus} kind={c.kind} chargeId={c._id}/>}<button className="business-link" onClick={() => adjust(c)}>Adjust</button></div>])} /></DataState>{data && <div className="business-pagination"><span>{data.total} charges · Page {page} of {Math.max(1, data.pages)}</span><label>Rows <select className={inputClass} value={limit} onChange={(e) => { setPage(1); setLimit(Number(e.target.value)); }}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option><option value={100}>100</option></select></label><button className="business-secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><button className="business-secondary" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</button></div>}
    {paymentCharge && <DashboardActionDialog kind="payment" initialResidentId={String(paymentCharge.residentId._id)} initialResident={paymentCharge.residentId} initialCharge={paymentCharge} propertyId={propertyId} onClose={() => setPaymentCharge(null)} onPaymentSaved={() => { setPaymentCharge(null); refresh(); toast('Payment recorded successfully.'); }} />}
  </>;
}

export function PaymentsPage() {
  const { ask, toast } = useFeedback();
  const [searchParams, setSearchParams] = useSearchParams(); const propertyId = searchParams.get('propertyId') ?? ''; const requestedReceiptId = searchParams.get('receipt'); const [residentId, setResidentId] = useState(''); const chargeData = useData<{ charges: Json[] }>(`/charges?limit=100&residentId=${residentId}`, Boolean(residentId)); const [notice, setNotice] = useState(''); const [receipt, setReceipt] = useState<Json | null>(null); const [allocationTarget, setAllocationTarget] = useState<Json | null>(null); const [paymentDialogOpen, setPaymentDialogOpen] = useState(false); const requestedAction = searchParams.get('action'); useEffect(() => { if (requestedAction !== 'record') return; setPaymentDialogOpen(true); setSearchParams((current) => { const next = new URLSearchParams(current); next.delete('action'); return next; }, { replace: true }); }, [requestedAction, setSearchParams]); const charges = (chargeData.data?.charges ?? []).filter((c) => c.balancePaise > 0 && String(c.residentId?._id ?? '') === residentId).sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
  async function showReceipt(paymentId: string) { try { const result = await api.get<Json>(`/payments/${paymentId}/receipt`); setReceipt({ ...result.payment, ...result, residentId: result.payment.residentId, allocatedPaise: result.payment.allocations.reduce((sum: number, item: Json) => sum + item.amountPaise, 0), unallocatedPaise: result.payment.amountPaise - result.payment.allocations.reduce((sum: number, item: Json) => sum + item.amountPaise, 0) }); } catch (e) { setNotice((e as Error).message); } }
  useEffect(() => { if (requestedReceiptId) void showReceipt(requestedReceiptId); }, [requestedReceiptId]);
  const closeReceipt = () => { setReceipt(null); if (requestedReceiptId) setSearchParams((current) => { const next = new URLSearchParams(current); next.delete('receipt'); return next; }, { replace: true }); };
  async function downloadReceipt() { if (!receipt) return; try { const pdfData = { ...receipt, receiptNumber: String(receipt.receiptNumber ?? `ASH-${new Date(receipt.paymentDate).getFullYear()}-${String(receipt._id).toUpperCase()}`), paymentDate: String(receipt.paymentDate), amountPaise: Number(receipt.amountPaise), method: String(receipt.method), allocatedPaise: Number(receipt.allocatedPaise), unallocatedPaise: Number(receipt.unallocatedPaise) }; await downloadReceiptPdf(pdfData, amountWords(receipt.amountPaise)); toast('Receipt PDF downloaded.'); } catch (error) { toast((error as Error).message, 'error'); } }
  async function printReceipt() { if (!receipt) return; try { const pdfData = { ...receipt, receiptNumber: String(receipt.receiptNumber ?? `ASH-${new Date(receipt.paymentDate).getFullYear()}-${String(receipt._id).toUpperCase()}`), paymentDate: String(receipt.paymentDate), amountPaise: Number(receipt.amountPaise), method: String(receipt.method), allocatedPaise: Number(receipt.allocatedPaise), unallocatedPaise: Number(receipt.unallocatedPaise) }; await printReceiptPdf(pdfData, amountWords(receipt.amountPaise)); } catch (error) { toast((error as Error).message, 'error'); } }
  async function shareReceipt() { if (!receipt) return; try { const pdfData = { ...receipt, receiptNumber: String(receipt.receiptNumber ?? `ASH-${new Date(receipt.paymentDate).getFullYear()}-${String(receipt._id).toUpperCase()}`), paymentDate: String(receipt.paymentDate), amountPaise: Number(receipt.amountPaise), method: String(receipt.method), allocatedPaise: Number(receipt.allocatedPaise), unallocatedPaise: Number(receipt.unallocatedPaise) }; await shareReceiptPdf(pdfData, amountWords(receipt.amountPaise)); } catch (error) { toast((error as Error).message, 'error'); } }
  async function allocate(payment: Json, form: HTMLFormElement) { const f = new FormData(form); try { await api.post(`/payments/${payment._id}/allocate`, { allocations: [{ chargeId: f.get('chargeId'), amount: Number(f.get('amount')) }] }); setNotice('Payment allocation recorded.'); setAllocationTarget(null); chargeData.refresh(); window.dispatchEvent(new Event('aashray:payment-ledger-updated')); } catch (e) { setNotice((e as Error).message); } }
  async function reverse(id: string) { const values = await ask({ title: 'Reverse this payment?', description: 'The reversal will restore allocated charge balances and remain in the audit trail.', confirmLabel: 'Reverse payment', destructive: true, fields: [{ name: 'reason', label: 'Reason for reversal', minLength: 5 }] }); if (!values) return; try { await api.post(`/payments/${id}/reverse`, { reason: values.reason }); toast('Payment reversed with an audit record.'); chargeData.refresh(); window.dispatchEvent(new Event('aashray:payment-ledger-updated')); } catch (e) { toast((e as Error).message, 'error'); } }
  return <>{paymentDialogOpen && <DashboardActionDialog kind="payment" propertyId={propertyId} onClose={() => { setPaymentDialogOpen(false); if (searchParams.get('action') === 'record') setSearchParams((current) => { const next = new URLSearchParams(current); next.delete('action'); return next; }, { replace: true }); }} onPaymentSaved={() => { chargeData.refresh(); window.dispatchEvent(new Event('aashray:payment-ledger-updated')); }} />}<PageHeading eyebrow="FINANCE" title="Payments" description="Record money received, allocate it to resident charges, and retain an auditable payment history." action={<button type="button" className="business-primary" onClick={() => setPaymentDialogOpen(true)}><Plus size={16}/> Record payment</button>} /><section className="payments-intro"><div className="payments-intro-mark"><WalletCards size={21}/></div><div><span className="payments-kicker">PAYMENT OPERATIONS</span><h2>Collect with confidence.</h2><p>Capture the payment, choose its allocation, then review before saving.</p></div><span className="payments-ledger-badge">AUDIT READY</span></section>{notice && <Notice tone={notice.startsWith('Payment') ? 'success' : 'error'}>{notice}</Notice>}<PaymentsByCategory propertyId={propertyId} onReceipt={(paymentId) => void showReceipt(paymentId)} onReverse={(paymentId) => void reverse(paymentId)} onAllocate={(payment) => { setResidentId(payment.residentId?._id ?? ""); setAllocationTarget(payment); }} />{allocationTarget && <section className="business-panel"><h2>Allocate unallocated payment</h2><p>{allocationTarget.residentId?.fullName} · {money(allocationTarget.unallocatedPaise)} available · {allocationTarget.method} · {dateText(allocationTarget.paymentDate)}</p><form className="business-form" onSubmit={(e) => { e.preventDefault(); void allocate(allocationTarget, e.currentTarget); }}><Field label="Outstanding charge"><select className={inputClass} name="chargeId" required><option value="">Choose charge</option>{charges.map((c) => <option key={c._id} value={c._id}>{c.description} · balance {money(c.balancePaise)}</option>)}</select></Field><Field label="Allocation amount (₹)"><input className={inputClass} name="amount" type="number" min="0.01" max={allocationTarget.unallocatedPaise / 100} step="0.01" defaultValue={allocationTarget.unallocatedPaise / 100} required /></Field><button className="business-primary" type="submit">Allocate payment</button><button className="business-secondary" type="button" onClick={() => setAllocationTarget(null)}>Cancel</button></form></section>}{receipt && <div className="receipt-overlay" role="dialog" aria-modal="true" aria-label="Payment receipt"><article className="receipt-card"><button className="business-secondary receipt-close" onClick={closeReceipt}>Close</button><p className="eyebrow">AASHRAY HOSPITALITY</p><h2>Payment receipt</h2><p>Receipt No: {receipt.receiptNumber ?? `ASH-${new Date(receipt.paymentDate).getFullYear()}-${String(receipt._id).toUpperCase()}`}</p><p>Resident: {receipt.residentId?.fullName} · {receipt.residentId?.residentId} · {receipt.residentId?.mobile}</p><p>Property / room / bed: {receipt.allocation?.roomId?.propertyId?.name ?? receipt.allocation?.roomId?.propertyName ?? '—'} / {receipt.allocation?.roomId?.roomNumber ?? '—'} / {receipt.allocation?.bedId ?? '—'}</p><p>Date: {dateText(receipt.paymentDate)}</p><p>Method: {receipt.method}</p><p>Reference: {receipt.reference || '—'}</p><p className="receipt-highlight"><span>AMOUNT RECEIVED</span><b>{money(receipt.amountPaise)}</b><small><strong>Billed period</strong>{receiptBilledPeriods(receipt.breakdown ?? [])}</small></p><p>In words: {amountWords(receipt.amountPaise)}</p>{(receipt.breakdown ?? []).map((item: Json) => <p key={String(item.chargeId)}>Allocated: {item.charge?.kind ?? 'Charge'} · {chargePeriodText(item.charge)} · {item.charge?.description ?? '—'} · {money(item.amountPaise)}</p>)}<p>Notes: {receipt.notes || '—'}</p><div className="receipt-signature">Received by: ____________________<br/><br/>Signature: ____________________</div><p className="receipt-disclaimer">This is a payment receipt, not a tax invoice.</p><p>Allocated: {money(receipt.allocatedPaise)} · Unallocated: {money(receipt.unallocatedPaise)}</p>{receipt.reversedAt && <Notice tone="error">Reversed · {receipt.reversalReason}</Notice>}<div className="business-actions receipt-actions"><button className="business-primary" onClick={() => void downloadReceipt()}>Download PDF</button><button className="business-secondary" onClick={() => void printReceipt()}>Print</button><button className="business-secondary" onClick={() => void shareReceipt()}>Share</button></div></article></div>}</>;
}

function PaymentsByCategory({ propertyId, onReceipt, onReverse, onAllocate }: { propertyId: string; onReceipt: (paymentId: string) => void; onReverse: (paymentId: string) => void; onAllocate: (payment: Json) => void }) {
  const [kind, setKind] = useState<'all' | 'rent' | 'utilities' | 'deposits'>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [reporting, setReporting] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setSearchQuery(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const params = new URLSearchParams();
  if (propertyId) params.set('propertyId', propertyId);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (searchQuery) params.set('search', searchQuery);
  const path = `/payment-ledger/${kind}?${params.toString()}`;
  const ledger = useData<{ rows: Json[] }>(path);
  const title = kind === 'all' ? 'All payment and deposit activity' : kind === 'rent' ? 'Rent payments' : kind === 'utilities' ? 'Utility bill payments' : 'Deposit transactions';
  useEffect(() => {
    const refreshLedger = () => ledger.refresh();
    window.addEventListener('aashray:payment-ledger-updated', refreshLedger);
    return () => window.removeEventListener('aashray:payment-ledger-updated', refreshLedger);
  }, [ledger.refresh]);

  async function generatePdf() {
    if (from && to && from > to) { setNotice('The end date must be the same as or later than the start date.'); return; }
    const printWindow = window.open('about:blank', '_blank');
    if (!printWindow) { setNotice('Allow pop-ups for this site to create a print-ready PDF.'); return; }
    printWindow.document.write('<title>Preparing report</title><p style="font:16px Arial;padding:32px;color:#34566b">Preparing your report for printing…</p>');
    setReporting(true); setNotice('');
    try {
      const reportParams = new URLSearchParams(params);
      if (search.trim()) reportParams.set('search', search.trim());
      const reportPath = `/payment-ledger/${kind}?${reportParams.toString()}`;
      const result = await api.get<{ rows: Json[] }>(reportPath);
      openReportPrintView(`${kind}-payments`, result.rows ?? [], { from, to, propertyId }, printWindow);
    } catch (error) { printWindow.close(); setNotice((error as Error).message); }
    finally { setReporting(false); }
  }

  const rows = (ledger.data?.rows ?? []).map((row) => {
    const paymentId = String(row.paymentId ?? row.id ?? '');
    const isDeposit = row.type === 'DEPOSIT' || kind === 'deposits';
    const type = row.type ?? (kind === 'rent' ? 'RENT' : kind === 'utilities' ? 'UTILITY' : 'DEPOSIT');
    const typeLabel: Record<string, string> = { RENT: 'Rent', UTILITY: 'Utility bill', MIXED: 'Rent + utility', DEPOSIT: 'Deposit', OTHER: 'Unallocated payment' };
    const actions = !isDeposit && paymentId ? <div className="business-actions"><button type="button" className="business-link" onClick={() => onReceipt(paymentId)}>Receipt</button>{row.status !== 'REVERSED' && <button type="button" className="business-link" onClick={() => onReverse(paymentId)}>Reverse</button>}{kind === 'all' && Number(row.unallocatedPaise) > 0 && row.status !== 'REVERSED' && <button type="button" className="business-link" onClick={() => onAllocate({ _id: paymentId, residentId: { _id: row.residentId, fullName: row.resident }, amountPaise: row.amountPaise, unallocatedPaise: row.unallocatedPaise, method: row.method, paymentDate: row.date })}>Allocate</button>}</div> : null;
    const detail = <>{row.description || row.reason || row.entry || '—'}{row.categoryAmountRupees != null && <small>Allocated: {money(Math.round(Number(row.categoryAmountRupees) * 100))}</small>}</>;
    return [dateText(row.date), <>{row.resident}<small>{row.propertyName || ''}</small></>, typeLabel[String(type)] ?? String(type).replaceAll('_', ' '), detail, row.method || '—', money(Math.round(Number(row.amountRupees) * 100)), row.reference || '—', row.notes || row.reason || '—', row.status || row.entry || '—', actions];
  });

  return <section className="business-panel payments-category-panel">
    <header className="payments-section-heading"><div><span className="payments-kicker">TRANSACTION LEDGER</span><h2>Payments & deposits</h2><p>Review all transactions in one list, filter by type, and generate a date ranged PDF report.</p></div></header>
    <div className="payments-category-toolbar">
      <div className="payments-category-tabs" role="tablist" aria-label="Payment category">
        {([['all', 'All activity'], ['rent', 'Rent'], ['utilities', 'Utility bills'], ['deposits', 'Deposits']] as const).map(([value, label]) => <button type="button" role="tab" aria-selected={kind === value} className={kind === value ? 'active' : ''} key={value} onClick={() => { setKind(value); setNotice(''); }}>{label}</button>)}
      </div>
      <div className="payments-report-filters"><div className="payments-ledger-search"><Field label="Search residents"><input className={inputClass} type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name or resident ID" aria-label="Search payments by resident name or ID" /></Field></div><Field label="From"><input className={inputClass} type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></Field><Field label="To"><input className={inputClass} type="date" value={to} onChange={(event) => setTo(event.target.value)} /></Field><button type="button" className="business-primary" disabled={reporting} onClick={() => void generatePdf()}><FileText size={15}/>{reporting ? 'Preparing PDF…' : 'Generate PDF report'}</button></div>
    </div>
    {notice && <Notice tone="error">{notice}</Notice>}
    <DataState error={ledger.error} loading={!ledger.data}>
      <Table columns={['Date', 'Resident', 'Type', 'Details', 'Method', 'Amount', 'Reference', 'Notes / reason', 'Status', 'Actions']} empty={`No ${kind === 'all' ? 'payment or deposit' : kind === 'rent' ? 'rent' : kind === 'utilities' ? 'utility bill' : 'deposit'} records match this date range.`} rows={rows} />
    </DataState>
    {ledger.data && <p className="payments-category-count">{ledger.data.rows.length.toLocaleString('en-IN')} {ledger.data.rows.length === 1 ? 'record' : 'records'} · {title}</p>}
  </section>;
}

export function MessagesPageLegacy() {
  const [searchParams] = useSearchParams(); const propertyId = searchParams.get('propertyId') ?? ''; const requestedResidentId = searchParams.get('residentId') ?? ''; const requestedKind = searchParams.get('messageType') ?? 'RENT_REMINDER'; const history = useData<{ messages: Json[] }>(`/messages${propertyId ? `?propertyId=${propertyId}` : ''}`); const [residentId, setResidentId] = useState(requestedResidentId); const [kind, setKind] = useState(requestedKind); const [custom, setCustom] = useState(''); const [prepared, setPrepared] = useState<Json | null>(null); const [notice, setNotice] = useState(''); const autoPrepareKey = useRef('');
  useEffect(() => { if (!requestedResidentId || autoPrepareKey.current === `${requestedResidentId}:${requestedKind}:${propertyId}`) return; autoPrepareKey.current = `${requestedResidentId}:${requestedKind}:${propertyId}`; setResidentId(requestedResidentId); setKind(requestedKind); void api.post<Json>('/messages/prepare', { residentId: requestedResidentId, ...(propertyId ? { propertyId } : {}), messageType: requestedKind, customMessage: '' }).then((result) => { setPrepared(result); setNotice('Preview ready. Review it before opening WhatsApp. No message has been sent.'); }).catch((error) => { setPrepared(null); setNotice((error as Error).message); }); }, [requestedResidentId, requestedKind, propertyId]);
  async function prepare(e: FormEvent) { e.preventDefault(); try { setPrepared(await api.post('/messages/prepare', { residentId, ...(propertyId ? { propertyId } : {}), messageType: kind, customMessage: custom })); setNotice('Preview ready. No message has been sent.'); } catch (e) { setNotice((e as Error).message); } }
  function openWhatsApp() { if (!prepared) return; window.open(prepared.whatsappUrl, '_blank', 'noopener,noreferrer'); void api.post(`/messages/${prepared.message._id}/opened`, {}).then(() => history.refresh()); setNotice('WhatsApp opened. Delivery must be completed manually in WhatsApp.'); }
  return <><PageHeading eyebrow="OPERATIONS" title="Reminders & Messages" description="Prepare messages, review them, then open WhatsApp for manual sending." />{notice && <Notice>{notice}</Notice>}<form className="business-form" onSubmit={prepare}><Field label="Resident"><ResidentSearchSelect className={inputClass} value={residentId} onChange={setResidentId} required propertyId={propertyId} status="ACTIVE" placeholder="Search residents" /></Field><Field label="Message type"><select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value)}><option value="RENT_REMINDER">Rent reminder</option><option value="OVERDUE">Overdue notice</option><option value="UTILITY">Utility reminder</option><option value="CUSTOM">Custom message</option></select></Field>{kind === 'CUSTOM' && <Field label="Message"><textarea className={inputClass} value={custom} onChange={(e) => setCustom(e.target.value)} rows={4} maxLength={4000} required /></Field>}<Submit><FileText size={15} /> Prepare preview</Submit></form>{prepared && <section className="business-panel"><h2>Preview</h2><p className="message-preview">{prepared.message.message}</p><button className="business-primary" onClick={openWhatsApp}><Send size={15} /> Open WhatsApp</button></section>}<section className="business-panel"><h2>Message history</h2><Table columns={['Prepared', 'Resident', 'Type', 'Status', 'Message']} empty="Prepared reminders will appear here." rows={(history.data?.messages ?? []).map((m) => [dateText(m.createdAt), m.residentId?.fullName ?? '—', m.messageType, m.status, <span className="message-cell">{m.message}</span>])} /></section></>;
}

type ReminderConversation = {
  key: string; residentId: string | null; name: string; phone: string;
  sent: number; submitted: number; failed: number; replies: number; lastSentAt: string | null;
  chargeSent: Record<string, number>; periodSent: Record<string, number>;
  latest: { time: string; text: string; incoming: boolean; status?: string };
};
function useReminderInbox(propertyId = '') {
  const { state } = useAuth();
  const user = state.status === 'authenticated' ? state.user : null;
  return useQuery({
    queryKey: ['reminder-inbox', user?.id, propertyId],
    queryFn: () => api.get<{ conversations: ReminderConversation[] }>('/messages/inbox' + (propertyId ? '?propertyId=' + encodeURIComponent(propertyId) : '')),
    enabled: Boolean(user && (user.role === 'SUPER_ADMIN' || user.permissions.includes('messages:read'))),
    staleTime: 15_000, refetchInterval: 20_000,
  });
}
function ReminderLink({ residentId, propertyId, status, kind = 'RENT', chargeId, periodKey, prepare = true, className = 'business-link' }: {
  residentId?: string; propertyId?: string; status?: string; kind?: string; chargeId?: string; periodKey?: string;
  prepare?: boolean; className?: string;
}) {
  const { state } = useAuth();
  const inbox = useReminderInbox();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [prepared, setPrepared] = useState<Json | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) setOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [open, busy]);
  if (!residentId || state.status !== 'authenticated') return null;
  const { role, permissions } = state.user;
  if (role !== 'SUPER_ADMIN' && !permissions.includes('messages:read')) return null;
  const canSend = role === 'SUPER_ADMIN' || permissions.includes('messages:send');
  const messageType = kind === 'UTILITY' ? 'UTILITY' : kind !== 'RENT' ? 'BALANCE' : status === 'OVERDUE' ? 'OVERDUE' : 'RENT_REMINDER';
  const params = new URLSearchParams({ residentId, messageType });
  if (propertyId) params.set('propertyId', propertyId);
  if (chargeId) params.set('chargeId', chargeId);
  if (kind === 'RENT' && periodKey && /^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey)) params.set('periodKey', periodKey);
  if (status === 'DUE_GRACE') params.set('rentStatus', status);
  const conversationParams = new URLSearchParams(params);
  conversationParams.set('view', 'conversation');
  const conversationUrl = '/messages?' + conversationParams;
  const summary = inbox.data?.conversations.find((entry) => entry.residentId === residentId);
  const linkedCount = chargeId ? summary?.chargeSent[chargeId] : periodKey ? summary?.periodSent[periodKey] : undefined;
  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ['reminder-inbox'] });
    void queryClient.invalidateQueries({ queryKey: ['reminder-thread'] });
  }
  async function preview() {
    setOpen(true); setBusy(true); setError(''); setPrepared(null);
    try { setPrepared(await api.post<Json>('/messages/prepare', { ...Object.fromEntries(params), customMessage: '' })); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  async function send() {
    if (!prepared || prepared.message.status !== 'PREPARED') return;
    setBusy(true); setError('');
    try {
      const result = await api.post<Json>('/messages/' + prepared.message._id + '/send-gupshup', {});
      setPrepared({ ...prepared, message: result.message });
    } catch (failure) { setError((failure as Error).message); setPrepared(null); }
    finally { setBusy(false); refresh(); }
  }
  async function openManually() {
    if (!prepared) return;
    window.open(prepared.whatsappUrl, '_blank', 'noopener,noreferrer');
    try { await api.post('/messages/' + prepared.message._id + '/opened', {}); setPrepared(null); refresh(); }
    catch (failure) { setError((failure as Error).message); }
  }
  return <span className="reminder-row-control">
    {prepare && canSend ? <button type="button" className={className} onClick={() => void preview()}>Remind</button> : <Link className={className} to={conversationUrl}>Messages</Link>}
    {inbox.data && <Link className="reminder-count" to={conversationUrl} title="All-time confirmed reminders sent to this resident">{summary?.sent ?? 0} sent{(chargeId || periodKey) && ` ? ${linkedCount ?? 0} linked`}{Boolean(summary?.submitted) && ` ? ${summary!.submitted} pending`}{Boolean(summary?.replies) && ` ? ${summary!.replies} ${summary!.replies === 1 ? 'reply' : 'replies'}`}</Link>}
    {inbox.isError && <small className="reminder-count">Count unavailable</small>}
    {open && createPortal(<div className="dashboard-modal-backdrop" onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget && !busy) setOpen(false); }}><section className="dashboard-vacancy-modal dashboard-action-modal reminder-preview-dialog" role="dialog" aria-modal="true" aria-label="Send payment reminder" onClick={(event) => event.stopPropagation()}>
      <header className="whatsapp-inbox-thread-header"><h2>Send payment reminder</h2><button type="button" className="business-secondary" disabled={busy} onClick={() => setOpen(false)} aria-label="Close reminder"><X size={18}/></button></header>
      <div className="reminder-preview-content">
      <p className="reminder-count">{summary?.sent ?? 0} confirmed sent to this resident{summary?.lastSentAt ? ' ? Last sent ' + dateText(summary.lastSentAt) : ''}.</p>
      {error && <Notice tone="error">{error}</Notice>}
      {busy && !prepared && <p role="status">Preparing reminder?</p>}
      {prepared && <><p className="message-preview">{prepared.message.message}</p>{prepared.message.status === 'PREPARED' ? <><div className="business-actions"><button type="button" className="business-primary" disabled={busy || !prepared.gupshupEligible || prepared.whatsappConsent?.status !== 'OPTED_IN'} onClick={() => void send()}><Send size={15}/> {busy ? 'Sending?' : 'Send using Gupshup'}</button><button type="button" className="business-secondary" disabled={busy} onClick={() => void openManually()}>Open WhatsApp manually</button></div>{prepared.whatsappConsent?.status !== 'OPTED_IN' && <p>Record the resident?s WhatsApp consent in their conversation before sending through Gupshup.</p>}{!prepared.gupshupEligible && <p>Only rent reminders currently have an approved WhatsApp template.</p>}</> : <Notice tone="success">Reminder submitted. Delivery status will update in the conversation.</Notice>}</>}
      {!busy && !prepared && <button type="button" className="business-secondary" onClick={() => void preview()}>Prepare again</button>}
      <div className="business-actions"><Link className="business-link" to={conversationUrl}>Open conversation</Link><button type="button" className="business-secondary" disabled={busy} onClick={() => setOpen(false)}>Done</button></div>
      </div>
    </section></div>, document.body)}
  </span>;
}

export function MessagesPage() {
  const [searchParams] = useSearchParams();
  const { state } = useAuth();
  const canSend = state.status === 'authenticated' && (state.user.role === 'SUPER_ADMIN' || state.user.permissions.includes('messages:send'));
  const propertyId = searchParams.get('propertyId') ?? '';
  const requestedResidentId = searchParams.get('residentId') ?? '';
  const requestedKind = searchParams.get('messageType') ?? 'RENT_REMINDER';
  const chargeId = searchParams.get('chargeId') ?? '';
  const periodKey = searchParams.get('periodKey') ?? '';
  const rentStatus = searchParams.get('rentStatus') ?? '';
  const conversationOnly = searchParams.get('view') === 'conversation';
  const history = useReminderInbox(propertyId);
  const queryClient = useQueryClient();
  const refreshHistory = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['reminder-inbox'] });
    void queryClient.invalidateQueries({ queryKey: ['reminder-thread'] });
  }, [queryClient]);
  const [residentId, setResidentId] = useState(requestedResidentId);
  const [kind, setKind] = useState(requestedKind);
  const [custom, setCustom] = useState('');
  const [prepared, setPrepared] = useState<Json | null>(null);
  const [notice, setNotice] = useState('');
  const [consentSource, setConsentSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [thread, setThread] = useState(requestedResidentId);
  const [query, setQuery] = useState('');
  const [repliesOnly, setRepliesOnly] = useState(false);
  const [composing, setComposing] = useState(Boolean(requestedResidentId) && !conversationOnly);
  const [preparing, setPreparing] = useState(false);
  const threadView = useRef<HTMLDivElement>(null);
  const autoPreview = useRef<{ key: string; request: Promise<Json> } | null>(null);
  const consent = useData<{ consent: Json }>('/residents/' + residentId + '/whatsapp-consent', Boolean(residentId));
  const threadQuery = useInfiniteQuery({
    queryKey: ['reminder-thread', state.status === 'authenticated' ? state.user.id : '', propertyId, thread],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ page: String(pageParam) });
      if (thread.startsWith('phone:')) params.set('sender', thread.slice(6));
      else params.set('residentId', thread);
      if (propertyId) params.set('propertyId', propertyId);
      return api.get<{ messages: Json[]; replies: Json[]; hasMore: boolean }>('/messages/thread?' + params);
    },
    enabled: Boolean(thread), initialPageParam: 1,
    getNextPageParam: (lastPage, pages) => lastPage.hasMore ? pages.length + 1 : undefined,
    refetchInterval: 20_000,
  });

  useEffect(() => {
    if (!requestedResidentId) return;
    let active = true;
    setResidentId(requestedResidentId);
    setThread(requestedResidentId);
    setKind(requestedKind);
    setComposing(canSend && !conversationOnly);
    setPrepared(null);
    setNotice('');
    if (conversationOnly || !canSend) { setPreparing(false); return; }
    setPreparing(true);
    const key = JSON.stringify([requestedResidentId, requestedKind, propertyId, chargeId, periodKey, rentStatus]);
    if (autoPreview.current?.key !== key) {
      autoPreview.current = { key, request: api.post<Json>('/messages/prepare', { residentId: requestedResidentId, ...(propertyId ? { propertyId } : {}), ...(chargeId ? { chargeId } : {}), ...(periodKey ? { periodKey } : {}), ...(rentStatus ? { rentStatus } : {}), messageType: requestedKind, customMessage: '' }) };
    }
    void autoPreview.current.request
      .then((result) => { if (active) { setPrepared(result); refreshHistory(); } })
      .catch((error) => { if (active) setNotice((error as Error).message); })
      .finally(() => { if (active) setPreparing(false); });
    return () => { active = false; };
  }, [requestedResidentId, requestedKind, propertyId, chargeId, periodKey, rentStatus, conversationOnly, canSend, refreshHistory]);

  async function prepare(event: FormEvent) {
    event.preventDefault(); setNotice('');
    setPreparing(true);
    const linked = residentId === requestedResidentId && kind === requestedKind;
    try {
      setPrepared(await api.post('/messages/prepare', { residentId, ...(propertyId ? { propertyId } : {}), ...(linked && chargeId ? { chargeId } : {}), ...(linked && periodKey ? { periodKey } : {}), ...(linked && rentStatus ? { rentStatus } : {}), messageType: kind, customMessage: custom }));
      setThread(residentId);
      refreshHistory();
    } catch (error) { setPrepared(null); setNotice((error as Error).message); } finally { setPreparing(false); }
  }
  async function saveConsent(status: 'OPTED_IN' | 'OPTED_OUT') {
    if (!residentId) return;
    if (status === 'OPTED_IN' && !consentSource) { setNotice('Choose how the resident gave consent first.'); return; }
    setBusy(true); setNotice('');
    try {
      await api.put('/residents/' + residentId + '/whatsapp-consent', { status, ...(status === 'OPTED_IN' ? { source: consentSource } : {}) });
      consent.refresh(); setNotice(status === 'OPTED_IN' ? 'WhatsApp consent recorded.' : 'WhatsApp consent withdrawn.');
    } catch (error) { setNotice((error as Error).message); } finally { setBusy(false); }
  }
  async function sendGupshup() {
    if (!prepared?.message?._id) return;
    setBusy(true); setNotice('');
    try {
      const result = await api.post<Json>('/messages/' + prepared.message._id + '/send-gupshup', {});
      setPrepared((current) => current ? { ...current, message: result.message } : current);
      setNotice('Reminder submitted to Gupshup. Delivery status will update when its callback arrives.'); refreshHistory();
    } catch (error) {
      setPrepared((current) => current ? { ...current, message: { ...current.message, status: 'FAILED' } } : current);
      setNotice((error as Error).message);
    } finally { setBusy(false); refreshHistory(); }
  }
  function openWhatsApp() {
    if (!prepared) return;
    window.open(prepared.whatsappUrl, '_blank', 'noopener,noreferrer');
    void api.post('/messages/' + prepared.message._id + '/opened', {}).then(() => refreshHistory());
    setNotice('WhatsApp opened. Complete sending manually in WhatsApp.');
  }

  const optedIn = consent.data?.consent?.status === 'OPTED_IN';
  const entries = (threadQuery.data?.pages ?? []).flatMap((page) => [
    ...page.messages.map((message) => ({ message, incoming: false, time: String(message.sentAt ?? message.openedAt ?? message.createdAt) })),
    ...page.replies.map((message) => ({ message, incoming: true, time: String(message.receivedAt) })),
  ]);
  const uniqueEntries = [...new Map(entries.map((entry) => [`${entry.incoming}:${entry.message._id}`, entry])).values()].sort((a, b) => a.time.localeCompare(b.time));
  const conversations = history.data?.conversations ?? [];
  const active = conversations.find((conversation) => conversation.key === thread);
  const newestEntry = uniqueEntries.at(-1)?.message._id;
  useEffect(() => {
    if (threadView.current) threadView.current.scrollTop = threadView.current.scrollHeight;
  }, [thread, newestEntry]);
  const visibleConversations = conversations.filter((conversation) =>
    (!repliesOnly || conversation.replies > 0) &&
    (conversation.name + ' ' + conversation.phone).toLowerCase().includes(query.trim().toLowerCase()));
  const totals = conversations.reduce((total, conversation) => ({ sent: total.sent + conversation.sent, submitted: total.submitted + conversation.submitted, failed: total.failed + conversation.failed, replies: total.replies + conversation.replies }), { sent: 0, submitted: 0, failed: 0, replies: 0 });
  function chooseConversation(key: string) {
    setThread(key);
    setResidentId(key.startsWith('phone:') ? '' : key);
    setKind('RENT_REMINDER');
    setPrepared(null);
    setCustom('');
    setConsentSource('');
    setNotice('');
    setComposing(false);
  }
  return <>
    <PageHeading eyebrow="OPERATIONS" title="Reminders & Messages" description="See resident replies, review delivery, and send payment reminders."
      action={canSend ? <button type="button" className="business-primary" disabled={busy || preparing} onClick={() => { chooseConversation(''); setComposing(true); }}><Plus size={15}/> New reminder</button> : undefined} />
    {history.data && <div className="whatsapp-inbox-statistics">{[["Confirmed sent", totals.sent], ["Awaiting delivery status", totals.submitted], ["Failed", totals.failed], ["Resident replies", totals.replies]].map(([label, value]) => <div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div>}
    <div className="whatsapp-inbox">
      <aside className="whatsapp-inbox-sidebar" aria-label="Conversations">
        <header><h2>Conversations</h2><button type="button" className="business-link" onClick={refreshHistory}>Refresh</button></header>
        <label className="business-search"><Search size={16}/><input aria-label="Search conversations" placeholder="Name or phone number" value={query} onChange={(event) => setQuery(event.target.value)}/></label>
        <label className="whatsapp-inbox-filter"><input type="checkbox" checked={repliesOnly} onChange={(event) => setRepliesOnly(event.target.checked)} /> With resident replies</label>
        <div className="whatsapp-inbox-conversations">
          <DataState error={history.error?.message ?? ''} loading={history.isPending}>
            {!visibleConversations.length && <p>{query || repliesOnly ? 'No conversations match.' : 'Resident conversations will appear here.'}</p>}
            {visibleConversations.map((conversation) => {
              const { key, latest } = conversation;
              return <button type="button" className="whatsapp-inbox-person" aria-pressed={thread === key} disabled={busy || preparing} key={key} onClick={() => chooseConversation(key)}>
                <span className="whatsapp-inbox-avatar"><Users size={17}/></span>
                <span><b>{conversation.name || conversation.phone}</b><small>{latest.incoming ? 'Reply: ' : ''}{latest.text}</small><small>{conversation.sent} sent ? {conversation.replies} replies{conversation.failed > 0 ? ` ? ${conversation.failed} failed` : ''}</small></span>
                <time dateTime={latest.time}>{dateText(latest.time)}</time>
              </button>;
            })}
          </DataState>
        </div>
      </aside>
      <section className="whatsapp-inbox-main" aria-label="Message thread">
        <header className="whatsapp-inbox-thread-header">
          <div><h2>{active?.name || active?.phone || (composing ? 'Prepare a reminder' : 'Message thread')}</h2>{active && <small>{active.phone} ? {active.sent} sent ? {active.submitted} pending ? {active.failed} failed ? {active.replies} replies</small>}</div>
          {canSend && residentId && !composing && <button type="button" className="business-secondary" onClick={() => setComposing(true)}><Plus size={15}/> Prepare reminder</button>}
        </header>
        {thread ? <div className="whatsapp-inbox-thread" aria-label="Conversation messages" ref={threadView}>
          {threadQuery.isPending && <p role="status">Loading messages?</p>}
          {threadQuery.error && <Notice tone="error">{threadQuery.error.message}</Notice>}
          {threadQuery.hasNextPage && <button type="button" className="business-secondary" disabled={threadQuery.isFetchingNextPage} onClick={() => void threadQuery.fetchNextPage()}>Load older messages</button>}
          {threadQuery.isSuccess && !uniqueEntries.length && <p>No sent messages or replies yet.</p>}
          {uniqueEntries.map(({ message, incoming, time }) => <article key={`${incoming}:${message._id}`} className={'whatsapp-inbox-bubble ' + (incoming ? 'is-incoming' : 'is-outgoing')}>
            <b>{incoming ? 'Resident reply' : String(message.messageType ?? 'Message').replaceAll('_', ' ').toLowerCase()}</b>
            <p>{message.message}</p>
            <small><time dateTime={time}>{new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(time))}</time>{!incoming && message.status && <span>{String(message.status).replaceAll('_', ' ')}</span>}</small>
            {message.providerError && <p className="whatsapp-inbox-error">{message.providerError}</p>}
          </article>)}
        </div> : !composing && <div className="whatsapp-inbox-empty"><EmptyState title="Choose a conversation" body="Read incoming replies and check the status of reminders." /></div>}
        {composing && canSend && <div className="whatsapp-inbox-composer">
    {notice && <Notice tone={/failed|error|not configured|choose|not opted/i.test(notice) ? 'error' : 'success'}>{notice}</Notice>}
    <form className="business-form" onSubmit={prepare}>
      <fieldset disabled={preparing || busy} className="whatsapp-inbox-fields">
      <Field label="Resident"><ResidentSearchSelect className={inputClass} value={residentId} onChange={(value) => { setResidentId(value); setThread(value); setPrepared(null); setConsentSource(''); setNotice(''); }} required propertyId={propertyId} placeholder="Search residents" /></Field>
      <Field label="Message type"><select className={inputClass} value={kind} onChange={(event) => { setKind(event.target.value); setPrepared(null); }}><option value="RENT_REMINDER">Rent reminder</option><option value="OVERDUE">Overdue notice</option><option value="UTILITY">Utility reminder</option><option value="BALANCE">Outstanding balance</option><option value="CUSTOM">Custom message</option></select></Field>
      {kind === 'CUSTOM' && <Field label="Message"><textarea className={inputClass} value={custom} onChange={(event) => setCustom(event.target.value)} rows={4} maxLength={4000} required /></Field>}
      <Submit><FileText size={15} /> {preparing ? 'Preparing…' : 'Prepare preview'}</Submit>
      </fieldset>
    </form>
    {residentId && <section className="business-panel whatsapp-consent-panel">
      <h2>WhatsApp consent</h2><p>Only record opt-in after the resident has actually agreed to receive WhatsApp reminders. Keep the signed form or other evidence in your records.</p>
      <div className="whatsapp-consent-controls">
        <Field label="Consent recorded via"><select className={inputClass} value={consentSource} onChange={(event) => setConsentSource(event.target.value)}><option value="">Choose source</option><option value="SIGNED_FORM">Signed consent form</option><option value="IN_PERSON">In person</option><option value="DIGITAL">Digital request</option><option value="OTHER">Other documented consent</option></select></Field>
        <span className={'business-status ' + (optedIn ? 'status-active' : '')}>Current status: {consent.data?.consent?.status ?? (consent.error ? 'Unavailable' : 'Loading')}</span>
        <button type="button" className="business-secondary" disabled={busy || !consentSource || optedIn} onClick={() => void saveConsent('OPTED_IN')}>Record opt-in</button>
        <button type="button" className="business-secondary" disabled={busy || !optedIn} onClick={() => void saveConsent('OPTED_OUT')}>Withdraw consent</button>
      </div>
    </section>}
    {prepared && <section className="business-panel"><h2>Preview</h2><p className="message-preview">{prepared.message.message}</p>
      <div className="business-actions">
        <button type="button" className="business-primary" disabled={busy || !prepared.gupshupEligible || !optedIn || prepared.message.status !== 'PREPARED'} onClick={() => void sendGupshup()}><Send size={15} /> {prepared.message.status === 'SUBMITTED' ? 'Submitted to Gupshup' : busy ? 'Sending…' : 'Send using Gupshup'}</button>
        <button type="button" className="business-secondary" disabled={busy || prepared.message.status !== 'PREPARED'} onClick={openWhatsApp}><Send size={15} /> Open WhatsApp manually</button>
      </div>
      {!optedIn && <p>Gupshup sending is disabled until consent is recorded for this resident.</p>}
      {!prepared.gupshupEligible && <p>This message type does not match the approved Gupshup rent reminder template.</p>}
    </section>}
        </div>}
      </section>
    </div>
  </>;
}

function localDateTimeInputValue(date = new Date()) {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function OwnerRemindersPage() {
  const { state } = useAuth();
  const isOwner = state.status === 'authenticated' && state.user.role === 'SUPER_ADMIN';
  const list = useData<{ reminders: Json[] }>('/reminders', isOwner);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  if (!isOwner) return <Navigate to="/dashboard" replace />;
  const active = (list.data?.reminders ?? []).filter((reminder) => reminder.active);
  const completed = (list.data?.reminders ?? []).filter((reminder) => !reminder.active);
  async function createReminder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setNotice(''); setSaving(true);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const repeatHours = Number(form.get('repeatEveryHours'));
    try {
      await api.post('/reminders', { title: form.get('title'), notes: form.get('notes'), dueAt: new Date(String(form.get('dueAt'))).toISOString(), repeatEveryHours: repeatHours > 0 ? repeatHours : null });
      formElement.reset(); setNotice('Reminder saved. It will alert you when it is due.'); list.refresh();
    } catch (error) { setNotice((error as Error).message); }
    finally { setSaving(false); }
  }
  async function acknowledge(reminder: Json) {
    try { await api.post(`/reminders/${reminder._id}/acknowledge`, {}); setNotice(reminder.repeatEveryHours ? 'Reminder acknowledged and scheduled for its next interval.' : 'Reminder completed.'); list.refresh(); }
    catch (error) { setNotice((error as Error).message); }
  }
  async function stop(reminder: Json) {
    try { await api.post(`/reminders/${reminder._id}/stop`, {}); setNotice('Reminder stopped.'); list.refresh(); }
    catch (error) { setNotice((error as Error).message); }
  }
  async function remove(reminder: Json) {
    try { await api.delete(`/reminders/${reminder._id}`); setNotice('Reminder deleted.'); list.refresh(); }
    catch (error) { setNotice((error as Error).message); }
  }
  return <><PageHeading eyebrow="OWNER TOOLS" title="My reminders" description="Create personal reminders and get an in-app alert when they are due." />{notice && <Notice>{notice}</Notice>}{list.error && <Notice tone="error">{list.error}</Notice>}
    <section className="business-panel owner-reminder-create"><div className="dashboard-panel-heading"><div><span className="dashboard-section-kicker">NEW REMINDER</span><h2>What should we remind you about?</h2><p>Reminders repeat from their scheduled time. Leave repeat turned off for a one-time reminder.</p></div><AlarmClock size={24}/></div><form className="business-form owner-reminder-form" onSubmit={(event) => void createReminder(event)}><Field label="Reminder"><input className={inputClass} name="title" maxLength={160} placeholder="e.g. Call the electrician" required /></Field><Field label="Date and time"><input className={inputClass} name="dueAt" type="datetime-local" defaultValue={localDateTimeInputValue()} required /></Field><Field label="Repeat every (hours)"><input className={inputClass} name="repeatEveryHours" type="number" min="1" max="8760" step="1" placeholder="Leave blank for one-time reminder" /></Field><Field label="Notes (optional)"><textarea className={inputClass} name="notes" rows={2} maxLength={2000} placeholder="Add any details you want to see in the alert" /></Field><div className="business-form-actions"><button className="business-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save reminder'}</button></div></form></section>
    <section className="business-panel owner-reminder-list"><div className="dashboard-panel-heading"><div><span className="dashboard-section-kicker">SCHEDULE</span><h2>Upcoming reminders</h2><p>{active.length} active reminder{active.length === 1 ? '' : 's'}.</p></div></div><DataState error={list.error} loading={!list.data}><div className="owner-reminder-cards">{active.map((reminder) => <article className="owner-reminder-card" key={reminder._id}><span className="owner-reminder-icon"><Clock3 size={18}/></span><div className="owner-reminder-copy"><h3>{reminder.title}</h3><p>{reminder.notes || 'No additional notes.'}</p><small>Due {dateText(reminder.dueAt)}{reminder.repeatEveryHours ? ` · Repeats every ${reminder.repeatEveryHours} hour${reminder.repeatEveryHours === 1 ? '' : 's'}` : ' · One time'}</small></div><div className="owner-reminder-actions"><button type="button" className="business-secondary" onClick={() => void acknowledge(reminder)}><Check size={15}/>{reminder.repeatEveryHours ? 'Acknowledge' : 'Complete'}</button><button type="button" className="business-secondary" onClick={() => void stop(reminder)}>Stop</button><button type="button" className="business-destructive" aria-label={`Delete reminder ${reminder.title}`} onClick={() => void remove(reminder)}><Trash2 size={15}/></button></div></article>)}</div></DataState></section>
    {completed.length > 0 && <section className="business-panel owner-reminder-list"><div className="dashboard-panel-heading"><div><span className="dashboard-section-kicker">HISTORY</span><h2>Completed and stopped</h2></div></div><div className="owner-reminder-cards">{completed.slice(0, 20).map((reminder) => <article className="owner-reminder-card owner-reminder-completed" key={reminder._id}><span className="owner-reminder-icon"><Check size={18}/></span><div className="owner-reminder-copy"><h3>{reminder.title}</h3><small>{reminder.stoppedAt ? 'Stopped' : 'Completed'} {dateText(reminder.stoppedAt ?? reminder.completedAt)}</small></div><button type="button" className="business-destructive" aria-label={`Delete reminder ${reminder.title}`} onClick={() => void remove(reminder)}><Trash2 size={15}/></button></article>)}</div></section>}
  </>;
}

export function StaffPage() {
  const { ask, toast } = useFeedback();
  const { data, error, refresh } = useData<{ staff: Json[] }>('/staff'); const propertyData = useData<{ properties: Json[] }>('/properties'); const [notice, setNotice] = useState('');
  const properties = (propertyData.data?.properties ?? []).filter((property) => property.active); const [creating, setCreating] = useState(false); const createInFlight = useRef(false);
  const [editing, setEditing] = useState<Json | null>(null); const [editPermissions, setEditPermissions] = useState<string[]>([]); const [editPropertyIds, setEditPropertyIds] = useState<string[]>([]);
  const permissionOptions = ['dashboard:read','residents:read','residents:write','rooms:read','rooms:write','billing:read','billing:write','payments:read','payments:write','utilities:read','utilities:write','messages:read','messages:send','reports:read','staff:read','settings:read'];
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (createInFlight.current) return;
    createInFlight.current = true; setCreating(true);
    const form = e.currentTarget; const f = new FormData(form); const permissions = f.getAll('permissions').map(String); const propertyIds = f.getAll('propertyIds').map(String);
    try { await api.post('/staff', { name: f.get('name'), email: f.get('email'), password: f.get('password'), permissions, propertyIds }); setNotice('Staff account created.'); form.reset(); refresh(); }
    catch (error) { setNotice((error as Error).message); }
    finally { createInFlight.current = false; setCreating(false); }
  }
  async function toggle(s: Json) { try { await api.patch(`/staff/${s.id}`, { active: !s.active }); setNotice('Staff access updated.'); refresh(); } catch (e) { setNotice((e as Error).message); } }
  function editAccess(s: Json) { setEditing(s); setEditPermissions(s.permissions ?? []); setEditPropertyIds(s.propertyIds ?? []); }
  async function saveAccess(e: FormEvent<HTMLFormElement>) { e.preventDefault(); if (!editing) return; try { await api.patch(`/staff/${editing.id}`, { permissions: editPermissions, propertyIds: editPropertyIds }); toast('Staff permissions and property access updated.'); setEditing(null); refresh(); } catch (e) { toast((e as Error).message, 'error'); } }
  async function resetPassword(s: Json) { const values = await ask({ title: `Reset password for ${s.email}?`, description: 'This will revoke the staff member’s existing sessions.', confirmLabel: 'Reset password', destructive: true, fields: [{ name: 'password', label: 'New password (at least 14 characters)', type: 'password', minLength: 14 }] }); if (!values) return; try { await api.post(`/staff/${s.id}/reset-password`, { password: values.password }); toast('Password reset and existing sessions revoked.'); refresh(); } catch (e) { toast((e as Error).message, 'error'); } }
  const toggleAccessItem = (list: string[], update: (value: string[]) => void, item: string) => update(list.includes(item) ? list.filter((value) => value !== item) : [...list, item]);
  return <><PageHeading eyebrow="ADMINISTRATION" title="Staff & Permissions" description="Choose each staff member’s permissions and the properties they can access." />{notice && <Notice>{notice}</Notice>}<form className="business-form" onSubmit={create}><Field label="Name"><input className={inputClass} name="name" required minLength={2} /></Field><Field label="Email"><input className={inputClass} type="email" name="email" required /></Field><Field label="Temporary password (14+ characters)"><input className={inputClass} type="password" name="password" minLength={14} required /></Field><fieldset className="permission-checks"><legend>Permissions</legend>{permissionOptions.map((p) => <label key={p}><input type="checkbox" name="permissions" value={p} />{p}</label>)}</fieldset><fieldset className="permission-checks"><legend>Properties this staff member can access</legend>{properties.length ? properties.map((p) => <label key={p._id}><input type="checkbox" name="propertyIds" value={p._id} />{p.name}</label>) : <p>Create a property before assigning access.</p>}</fieldset><Submit disabled={creating}>{creating ? 'Creating staff account…' : 'Create staff account'}</Submit></form>{editing && <form className="business-form" onSubmit={saveAccess}><h2>Edit access: {editing.name}</h2><fieldset className="permission-checks"><legend>Permissions</legend>{permissionOptions.map((p) => <label key={p}><input type="checkbox" checked={editPermissions.includes(p)} onChange={() => toggleAccessItem(editPermissions, setEditPermissions, p)} />{p}</label>)}</fieldset><fieldset className="permission-checks"><legend>Properties this staff member can access</legend>{properties.map((p) => <label key={p._id}><input type="checkbox" checked={editPropertyIds.includes(p._id)} onChange={() => toggleAccessItem(editPropertyIds, setEditPropertyIds, p._id)} />{p.name}</label>)}</fieldset><div className="business-actions"><Submit>Save access</Submit><button type="button" className="business-secondary" onClick={() => setEditing(null)}>Cancel</button></div></form>}<DataState error={error} loading={!data}><Table columns={['Name', 'Email', 'Permissions', 'Property access', 'Last login', 'Access']} empty="Staff accounts you create will appear here." rows={(data?.staff ?? []).map((s) => [s.name, s.email, <div className="business-actions"><span>{s.permissions.join(', ') || 'None'}</span><button className="business-link" onClick={() => editAccess(s)}>Edit</button></div>, (s.propertyIds ?? []).map((id: string) => properties.find((property) => property._id === id)?.name ?? 'Former property').join(', ') || 'No properties', dateText(s.lastLoginAt), <div className="business-actions"><button className="business-link" onClick={() => toggle(s)}>{s.active ? 'Deactivate' : 'Activate'}</button><button className="business-link" onClick={() => resetPassword(s)}>Reset password</button></div>])} /></DataState></>;
}

const reportLabels = ['residents','occupancy','rent','overdue','collections','outstanding','utilities','admissions'];
export function ReportsPage() {
  const [searchParams, setSearchParams] = useSearchParams(); const propertyId = searchParams.get('propertyId') ?? ''; const [report, setReport] = useState(searchParams.get('report') || 'residents'); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [notice, setNotice] = useState(''); const [busy, setBusy] = useState(false); const propertyData = useData<{ properties: Json[] }>('/properties'); const propertyOptions = propertyData.data?.properties ?? [];
  function chooseProperty(value: string) { const next = new URLSearchParams(searchParams); if (value) next.set('propertyId', value); else next.delete('propertyId'); setSearchParams(next); }
  function reportParams(format?: string) { const params = new URLSearchParams(); if (format) params.set('format', format); if (propertyId) params.set('propertyId', propertyId); if (from) params.set('from', from); if (to) params.set('to', to); return params; }
  async function downloadCsv() { setBusy(true); setNotice(''); try { await api.download(`/reports/${report}?${reportParams('csv')}`, `aashray-${report}.csv`); } catch (e) { setNotice((e as Error).message); } finally { setBusy(false); } }
  async function downloadPdf() { const printWindow = window.open('about:blank', '_blank'); if (!printWindow) { setNotice('Allow pop-ups for this site to create a print-ready PDF.'); return; } printWindow.document.write('<title>Preparing report</title><p style="font:16px Arial;padding:32px;color:#34566b">Preparing your report for printing…</p>'); setBusy(true); setNotice(''); try { const result = await api.get<{ rows: Json[] }>(`/reports/${report}?${reportParams()}`); openReportPrintView(report, result.rows ?? [], { from, to, propertyId }, printWindow); } catch (e) { printWindow.close(); setNotice((e as Error).message); } finally { setBusy(false); } }
  return <div className="reports-page"><PageHeading eyebrow="INSIGHTS" title="Reports" description="Create polished, date-scoped exports from your operational and financial records." />{notice && <Notice tone="error">{notice}</Notice>}<section className="reports-intro"><span className="reports-intro-icon"><FileText size={22}/></span><div><span className="reports-kicker">AASHRAY REPORTING</span><h2>Clear records. Ready to share.</h2><p>Choose a report, property and period. Print the formatted report and save it as a PDF, or use CSV for spreadsheets.</p></div></section><section className="business-panel reports-builder"><header><span className="reports-kicker">REPORT BUILDER</span><h2>Choose your report</h2><p>Exports use the current report service and permission scope.</p></header><div className="business-form reports-filter-form"><Field label="Report"><select className={inputClass} value={report} onChange={(e) => setReport(e.target.value)}>{reportLabels.map((r) => <option key={r} value={r}>{r[0]!.toUpperCase() + r.slice(1)}</option>)}</select></Field><Field label="Property"><select className={inputClass} value={propertyId} onChange={(e) => chooseProperty(e.target.value)}><option value="">All properties</option>{propertyOptions.map((property) => <option key={property._id} value={property._id}>{property.name}</option>)}</select></Field><Field label="From"><input className={inputClass} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="To"><input className={inputClass} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field><div className="reports-export-actions"><button type="button" className="business-primary" disabled={busy} onClick={() => void downloadPdf()}><FileText size={16}/>{busy ? 'Preparing report…' : 'Print / Save PDF'}</button><button type="button" className="business-secondary" disabled={busy} onClick={() => void downloadCsv()}><ArrowDownToLine size={16}/>{busy ? 'Preparing…' : 'Download CSV'}</button></div></div></section><section className="reports-format-note"><b>PDF reports</b><span>Opens a print-ready report in a new tab. Use the browser print dialog to save as PDF. Financial figures and status values match the report service.</span></section></div>;
}

function DashboardActionDialog({ kind, onClose, onPaymentSaved, initialResidentId = '', initialResident, initialCharge, propertyId = '' }: { kind: 'payment' | 'report'; onClose: () => void; onPaymentSaved: () => void; initialResidentId?: string; initialResident?: Json; initialCharge?: Json; propertyId?: string }) {
  const residentsData = useData<{ residents: Json[] }>(`/residents?limit=100${propertyId ? `&propertyId=${propertyId}` : ''}`, kind === 'payment' && !initialCharge);
  const [residentId, setResidentId] = useState(initialResidentId);
  const chargesData = useData<{ charges: Json[] }>(`/charges?limit=100&residentId=${residentId}`, kind === 'payment' && Boolean(residentId) && !initialCharge);
  const charges = (initialCharge ? [initialCharge] : chargesData.data?.charges ?? []).filter((charge) => charge.balancePaise > 0 && String(charge.residentId?._id ?? '') === residentId).sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());
  const [chargeId, setChargeId] = useState(String(initialCharge?._id ?? ''));
  const [review, setReview] = useState<Json | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const paymentKey = useRef(crypto.randomUUID());
  const [report, setReport] = useState('residents');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);
  useEffect(() => { if (residentId && chargesData.data && !charges.some((charge) => charge._id === chargeId)) setChargeId(charges[0]?._id ?? ''); }, [residentId, chargesData.data, charges, chargeId]);
  async function savePayment() {
    if (!review) return;
    setBusy(true); setMessage('');
    try {
      await api.post('/payments', { residentId, amount: review.amount, paymentDate: review.paymentDate, method: review.method, reference: review.reference, notes: review.notes, allocations: review.chargeId ? [{ chargeId: review.chargeId, amount: review.allocatedAmount || review.amount }] : [], idempotencyKey: paymentKey.current });
      setMessage('Payment recorded successfully.');
      setReview(null);
      paymentKey.current = crypto.randomUUID();
      onPaymentSaved();
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }
  async function downloadReport() {
    const params = new URLSearchParams({ format: 'csv' });
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    setBusy(true); setMessage('');
    try { await api.download(`/reports/${report}?${params}`, `aashray-${report}.csv`); }
    catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }
  async function downloadReportPdfFromDashboard() {
    const params = new URLSearchParams(); if (propertyId) params.set('propertyId', propertyId); if (from) params.set('from', from); if (to) params.set('to', to);
    const printWindow = window.open('about:blank', '_blank'); if (!printWindow) { setMessage('Allow pop-ups for this site to create a print-ready PDF.'); return; }
    printWindow.document.write('<title>Preparing report</title><p style="font:16px Arial;padding:32px;color:#34566b">Preparing your report for printing…</p>');
    setBusy(true); setMessage('');
    try { const result = await api.get<{ rows: Json[] }>(`/reports/${report}?${params}`); openReportPrintView(report, result.rows ?? [], { from, to, propertyId }, printWindow); }
    catch (error) { printWindow.close(); setMessage((error as Error).message); }
    finally { setBusy(false); }
  }
  const residents = residentsData.data?.residents ?? [];
  const paymentResidents = initialResident && !residents.some((resident) => resident._id === initialResident._id) ? [initialResident, ...residents] : residents;
  const selectedResident = paymentResidents.find((resident) => resident._id === residentId);
  const residentSearchExtras = initialResident ? [{ _id: String(initialResident._id ?? ''), fullName: String(initialResident.fullName ?? ''), residentId: String(initialResident.residentId ?? ''), mobile: String(initialResident.mobile ?? ''), status: String(initialResident.status ?? '') }] : [];
  return <div className="dashboard-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="dashboard-vacancy-modal dashboard-action-modal" role="dialog" aria-modal="true" aria-labelledby="dashboard-action-title">
      <header className="dashboard-vacancy-modal-header"><div><span>{kind === 'payment' ? 'FINANCE' : 'INSIGHTS'}</span><h2 id="dashboard-action-title">{kind === 'payment' ? review ? 'Review payment' : 'Record payment' : 'Generate report'}</h2><p>{kind === 'payment' ? 'Record money received and choose whether to allocate it to an outstanding charge.' : 'Choose a report and date range, then export as a PDF or CSV.'}</p></div><button type="button" className="dashboard-modal-close" aria-label="Close dialog" disabled={busy} onClick={onClose}><X size={19}/></button></header>
      <div className="dashboard-action-content">
        {message && <Notice tone={message.includes('successfully') ? 'success' : 'error'}>{message}</Notice>}
        {kind === 'payment' && !review && <form className="business-form dashboard-action-form" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); setReview({ amount: Number(form.get('amount')), allocatedAmount: form.get('allocatedAmount') ? Number(form.get('allocatedAmount')) : null, paymentDate: String(form.get('paymentDate')), method: String(form.get('method')), reference: String(form.get('reference') ?? ''), notes: String(form.get('notes') ?? ''), chargeId }); }}>
          <Field label="Resident">{initialCharge ? <input className={inputClass} value={initialResident?.fullName ?? 'Resident'} readOnly /> : <ResidentSearchSelect className={inputClass} required value={residentId} onChange={(value) => { setResidentId(value); setChargeId(''); }} propertyId={propertyId} includeInactive extraResidents={residentSearchExtras} placeholder="Search residents" />}</Field>
          <Field label={initialCharge ? 'Outstanding charge' : 'Outstanding charge (optional)'}>{initialCharge ? <input className={inputClass} value={`${initialCharge.description} · balance ${money(initialCharge.balancePaise)}`} readOnly /> : <select className={inputClass} value={chargeId} onChange={(event) => setChargeId(event.target.value)}><option value="">Leave unallocated</option>{charges.map((charge) => <option key={charge._id} value={charge._id}>{charge.description} · balance {money(charge.balancePaise)}</option>)}</select>}</Field>
          <Field label="Amount received (₹)"><input className={inputClass} name="amount" type="number" min="0.01" step="0.01" defaultValue={initialCharge ? (Number(initialCharge.balancePaise) / 100).toFixed(2) : undefined} required /></Field>
          <Field label="Amount allocated (₹), if different"><input className={inputClass} name="allocatedAmount" type="number" min="0.01" step="0.01" /></Field>
          <Field label="Payment date"><input className={inputClass} name="paymentDate" type="date" defaultValue={businessToday()} required /></Field>
          <Field label="Method"><select className={inputClass} name="method"><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option><option value="OTHER">Other</option></select></Field>
          <Field label="Reference"><input className={inputClass} name="reference" /></Field><Field label="Notes"><input className={inputClass} name="notes" /></Field>
          <div className="business-form-actions"><button className="business-primary" type="submit" disabled={!residentId || (!initialCharge && !residentsData.data)}>Review payment</button></div>
        </form>}
        {kind === 'payment' && review && <div className="dashboard-action-review"><p><b>{selectedResident?.fullName ?? 'Resident'}</b> · {money(Math.round(review.amount * 100))} · {review.method} · {dateText(review.paymentDate)}</p><p>{review.chargeId ? `Allocate ${money(Math.round(Number(review.allocatedAmount || review.amount) * 100))} to ${charges.find((charge) => charge._id === review.chargeId)?.description ?? 'the selected charge'}.` : 'Leave this payment unallocated.'}</p>{review.notes && <p><b>Notes:</b> {review.notes}</p>}<div className="business-actions"><button className="business-primary" type="button" disabled={busy} onClick={() => void savePayment()}>{busy ? 'Recording…' : 'Confirm and record'}</button><button className="business-secondary" type="button" disabled={busy} onClick={() => setReview(null)}>Back to edit</button></div></div>}
        {kind === 'payment' && message.includes('successfully') && <div className="business-actions dashboard-action-done"><button className="business-primary" type="button" onClick={onClose}>Done</button></div>}
        {kind === 'report' && <div className="business-form dashboard-action-form"><Field label="Report"><select className={inputClass} value={report} onChange={(event) => setReport(event.target.value)}>{reportLabels.map((name) => <option key={name} value={name}>{name[0]!.toUpperCase() + name.slice(1)}</option>)}</select></Field><Field label="From"><input className={inputClass} type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></Field><Field label="To"><input className={inputClass} type="date" value={to} onChange={(event) => setTo(event.target.value)} /></Field><div className="business-form-actions"><button className="business-primary" type="button" disabled={busy} onClick={() => void downloadReportPdfFromDashboard()}><FileText size={16}/>{busy ? 'Preparing…' : 'Print / Save PDF'}</button><button className="business-secondary" type="button" disabled={busy} onClick={() => void downloadReport()}><ArrowDownToLine size={16}/>{busy ? 'Preparing…' : 'Download CSV'}</button></div></div>}
      </div>
    </section>
  </div>;
}

export function SettingsPage() {
  const { data, error, refresh } = useData<{ settings: Json }>('/settings'); const [notice, setNotice] = useState(''); const settings = data?.settings;
  async function save(e: FormEvent<HTMLFormElement>) { e.preventDefault(); const f = new FormData(e.currentTarget); try { await api.put('/settings', { businessName: f.get('businessName'), contactPhone: f.get('contactPhone'), contactEmail: f.get('contactEmail'), timezone: 'Asia/Kolkata', reminderOffsets: String(f.get('reminderOffsets')).split(',').map(Number).filter(Number.isFinite), paymentMethods: f.getAll('paymentMethods').map(String), utilityTypes: String(f.get('utilityTypes')).split(',').map((v) => v.trim()).filter(Boolean), whatsappPhoneNumberId: f.get('whatsappPhoneNumberId'), whatsappBusinessAccountId: f.get('whatsappBusinessAccountId'), whatsappAutoRemindersEnabled: false }); setNotice('Settings saved.'); refresh(); } catch (e) { setNotice((e as Error).message); } }
  return <><PageHeading eyebrow="ADMINISTRATION" title="Settings" description="Business details, billing defaults, and integration readiness." />{notice && <Notice>{notice}</Notice>}{error && <Notice tone="error">{error}</Notice>}{settings && <form className="business-form" onSubmit={save}><Field label="Business name"><input className={inputClass} name="businessName" defaultValue={settings.businessName} required /></Field><Field label="Contact phone"><input className={inputClass} name="contactPhone" defaultValue={settings.contactPhone} /></Field><Field label="Contact email"><input className={inputClass} name="contactEmail" type="email" defaultValue={settings.contactEmail} /></Field><Field label="Timezone"><input className={inputClass} value="Asia/Kolkata" readOnly /></Field><Field label="Reminder offsets (days; negative means overdue)"><input className={inputClass} name="reminderOffsets" defaultValue={settings.reminderOffsets?.join(',')} /></Field><fieldset className="permission-checks"><legend>Accepted payment methods</legend>{[['CASH','Cash'],['UPI','UPI'],['BANK_TRANSFER','Bank transfer'],['OTHER','Other']].map(([value,label]) => <label key={value}><input type="checkbox" name="paymentMethods" value={value} defaultChecked={settings.paymentMethods?.includes(value)} />{label}</label>)}</fieldset><Field label="Utility types (comma separated)"><input className={inputClass} name="utilityTypes" defaultValue={settings.utilityTypes?.join(',')} /></Field><Field label="WhatsApp phone number ID"><input className={inputClass} name="whatsappPhoneNumberId" defaultValue={settings.whatsappPhoneNumberId} /></Field><Field label="WhatsApp business account ID"><input className={inputClass} name="whatsappBusinessAccountId" defaultValue={settings.whatsappBusinessAccountId} /></Field><div className="settings-status"><b>WhatsApp Cloud API</b><span>{settings.whatsappConfigured ? 'Credentials detected; automated delivery remains disabled.' : 'Awaiting server-side access token and Meta identifiers.'}</span><small>Manual click-to-chat is available. Automated messages are not sent.</small></div><Submit>Save settings</Submit></form>}<DataDangerZone /></>;
}

function DataDangerZone() {
  const { state } = useAuth(); const { ask, toast } = useFeedback(); const navigate = useNavigate();
  if (state.status !== 'authenticated' || state.user.role !== 'SUPER_ADMIN') return null;
  async function deleteAll() {
    try {
      const summary = await api.get<{ counts: Record<string, number>; warning: string }>('/admin/operational-data/summary');
      const counts = Object.entries(summary.counts).map(([name, count]) => `${name}: ${count}`).join(' · ');
      const values = await ask({ title: 'Delete all operational data?', description: `${summary.warning} Current records: ${counts}. This action cannot be undone.`, confirmLabel: 'Delete all data', destructive: true, fields: [{ name: 'confirmation', label: 'Type DELETE ALL to confirm', minLength: 10 }, { name: 'reason', label: 'Reason for deletion', placeholder: 'Required for the audit record', minLength: 5 }] });
      if (!values) return;
      if (values.confirmation !== 'DELETE ALL') { toast('Confirmation text did not match. No records were deleted.', 'error'); return; }
      await api.delete<{ deleted: boolean; counts: Record<string, number> }>('/admin/operational-data', values);
      toast('Operational data deleted. Your Super Admin account and business settings were kept.');
      navigate('/', { replace: true });
    } catch (error) { toast((error as Error).message, 'error'); }
  }
  return <section className="business-panel danger-zone"><h2>Data management</h2><p>Remove individual residents or properties from their records. The full reset deletes all operational and financial records, while keeping this Super Admin account and business settings.</p><button className="business-destructive" onClick={() => void deleteAll()}>Delete all operational data</button></section>;
}

type DashboardRentSummaryKind = 'billed' | 'collected' | 'outstanding';
type RentHistoryResponse = { periodKey: string; rows: Json[]; periods: { periodKey: string; billedPaise: number; collectedPaise: number; outstandingPaise: number }[]; totals: { billedPaise: number; collectedPaise: number; outstandingPaise: number } };
function rentHistoryMonthLabel(periodKey: string) { return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${periodKey}-01T00:00:00.000Z`)); }
export function RentHistoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [residentSearch, setResidentSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [balanceFilter, setBalanceFilter] = useState('ALL');
  const currentPeriod = businessToday().slice(0, 7);
  const periodKey = /^\d{4}-(0[1-9]|1[0-2])$/.test(searchParams.get('period') ?? '') ? searchParams.get('period')! : currentPeriod;
  const { data, error } = useData<RentHistoryResponse>(`/dashboard/rent-summary?periodKey=${encodeURIComponent(periodKey)}`);
  const periods = [...(data?.periods ?? [])];
  if (!periods.some((period) => period.periodKey === currentPeriod)) periods.unshift({ periodKey: currentPeriod, billedPaise: 0, collectedPaise: 0, outstandingPaise: 0 });
  if (!periods.some((period) => period.periodKey === periodKey)) periods.unshift({ periodKey, billedPaise: 0, collectedPaise: 0, outstandingPaise: 0 });
  periods.sort((a, b) => b.periodKey.localeCompare(a.periodKey));
  const totals = data?.totals ?? { billedPaise: 0, collectedPaise: 0, outstandingPaise: 0 };
  const rows = [...(data?.rows ?? [])].sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? '')));
  const normalizedSearch = residentSearch.trim().toLocaleLowerCase();
  const visibleRows = rows.filter((row) => {
    const matchesSearch = !normalizedSearch || `${row.name ?? ''} ${row.residentId ?? ''}`.toLocaleLowerCase().includes(normalizedSearch);
    const outstanding = Number(row.outstandingPaise ?? 0);
    const status = String(row.status ?? '').toUpperCase();
    const matchesStatus = statusFilter === 'ALL' || status === statusFilter;
    const matchesBalance = balanceFilter === 'ALL' || (balanceFilter === 'OUTSTANDING' ? outstanding > 0 : outstanding === 0);
    return matchesSearch && matchesStatus && matchesBalance;
  });
  const filtersActive = Boolean(residentSearch || statusFilter !== 'ALL' || balanceFilter !== 'ALL');
  const selectPeriod = (nextPeriod: string) => setSearchParams((current) => { const next = new URLSearchParams(current); next.set('period', nextPeriod); return next; });
  return <div className="rent-history-page">
    <PageHeading eyebrow="FINANCE · MONTHLY REVIEW" title="Rent by month" description="Review rent billed, collected, and still outstanding for each billing period. Select a month to see every resident and their balance." />
    <section className="rent-history-selector business-panel" aria-label="Billing period selector">
      <div><span className="dashboard-section-kicker">SELECT A BILLING PERIOD</span><h2>{rentHistoryMonthLabel(periodKey)}</h2><p>{rows.length} resident{rows.length === 1 ? '' : 's'} with rent records in this period.</p></div>
      <label className="business-field" htmlFor="rent-history-period"><span>Billing month</span><select id="rent-history-period" className="business-input" value={periodKey} onChange={(event) => selectPeriod(event.target.value)}>{periods.map((period) => <option key={period.periodKey} value={period.periodKey}>{rentHistoryMonthLabel(period.periodKey)}</option>)}</select></label>
    </section>
    <DataState error={error} loading={!data}>
      <div className="rent-history-totals" aria-label={`${rentHistoryMonthLabel(periodKey)} totals`}>
        <article><span>Rent billed</span><strong>{money(totals.billedPaise)}</strong><small>Total rent charges issued for this billing period</small></article>
        <article><span>Rent collected</span><strong>{money(totals.collectedPaise)}</strong><small>Payments allocated to this period’s rent</small></article>
        <article className={totals.outstandingPaise > 0 ? 'rent-history-balance-due' : ''}><span>Outstanding</span><strong>{money(totals.outstandingPaise)}</strong><small>Unpaid balance remaining for this period</small></article>
      </div>
      <section className="business-panel rent-history-ledger"><header><div><span className="dashboard-section-kicker">RESIDENT BREAKDOWN</span><h2>{rentHistoryMonthLabel(periodKey)} rent ledger</h2><p>Each resident appears once with amounts allocated to this billing month.</p></div><span className="rent-history-record-count">{visibleRows.length}{filtersActive ? ` of ${rows.length}` : ''} records</span></header>
        <div className="rent-history-filters"><label className="business-search"><Search size={16}/><input aria-label="Search residents by name or ID" value={residentSearch} onChange={(event) => setResidentSearch(event.target.value)} placeholder="Search resident name or ID" /></label><label className="business-field"><span>Status</span><select className="business-input" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="ALL">All statuses</option><option value="UPCOMING">Upcoming</option><option value="DUE_GRACE">Due grace</option><option value="OVERDUE">Overdue</option><option value="CLEARED">Cleared</option><option value="MIGRATED">Migrated</option></select></label><label className="business-field"><span>Balance</span><select className="business-input" value={balanceFilter} onChange={(event) => setBalanceFilter(event.target.value)}><option value="ALL">Any balance</option><option value="OUTSTANDING">Outstanding only</option><option value="CLEARED">No balance</option></select></label>{filtersActive && <button type="button" className="business-secondary rent-history-clear" onClick={() => { setResidentSearch(''); setStatusFilter('ALL'); setBalanceFilter('ALL'); }}>Clear filters</button>}</div>
        <Table columns={['Resident', 'Due date', 'Rent billed', 'Collected', 'Outstanding', 'Status', 'Actions']} empty={filtersActive ? 'No residents match this search and filter combination.' : `No rent charges were recorded for ${rentHistoryMonthLabel(periodKey)}.`} rows={visibleRows.map((row) => [<Link className="rent-history-resident" to={`/residents/${row.residentObjectId}`}>{row.name || 'Resident'}<small>{row.propertyName || ''}</small></Link>, dateText(row.dueAt), money(Number(row.billedPaise ?? 0)), money(Number(row.collectedPaise ?? 0)), <strong className={Number(row.outstandingPaise ?? 0) > 0 ? 'rent-history-row-balance' : ''}>{money(Number(row.outstandingPaise ?? 0))}</strong>, <span className={`business-status rent-history-status rent-history-status-${String(row.status ?? '').toLowerCase()}`}>{String(row.status ?? 'UNKNOWN').replaceAll('_', ' ')}</span>, Number(row.outstandingPaise) > 0 ? <ReminderLink key={row.residentObjectId} residentId={row.residentObjectId} periodKey={periodKey} status={row.status}/> : null])}/>
      </section>
      <section className="rent-history-periods"><header><div><span className="dashboard-section-kicker">ALL BILLING PERIODS</span><h2>Monthly overview</h2><p>Choose any month to compare its totals and resident balances.</p></div></header><div className="rent-history-period-grid">{periods.map((period) => <button type="button" key={period.periodKey} className={`rent-history-period-card ${period.periodKey === periodKey ? 'rent-history-period-selected' : ''}`} onClick={() => selectPeriod(period.periodKey)} aria-pressed={period.periodKey === periodKey}><span>{rentHistoryMonthLabel(period.periodKey)}</span><strong>{money(period.billedPaise)}</strong><small>Collected {money(period.collectedPaise)}</small><b className={period.outstandingPaise > 0 ? 'rent-history-row-balance' : ''}>{money(period.outstandingPaise)} outstanding</b></button>)}</div></section>
    </DataState>
  </div>;
}
function DashboardRentSummaryDialog({ kind, periodKey, onClose }: { kind: DashboardRentSummaryKind; periodKey: string; onClose: () => void }) {
  const { data, error } = useData<{ rows: Json[] }>(`/dashboard/rent-summary?periodKey=${encodeURIComponent(periodKey)}`);
  const labels: Record<DashboardRentSummaryKind, string> = { billed: 'Rent billed', collected: 'Rent collected', outstanding: 'Outstanding this month' };
  const amountKey: Record<DashboardRentSummaryKind, string> = { billed: 'billedPaise', collected: 'collectedPaise', outstanding: 'outstandingPaise' };
  const rows = (data?.rows ?? []).filter((row) => Number(row[amountKey[kind]] ?? 0) > 0);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);
  return <div className="dashboard-modal-backdrop" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="dashboard-vacancy-modal dashboard-rent-summary-modal" role="dialog" aria-modal="true" aria-labelledby="dashboard-rent-summary-title" onClick={(event) => event.stopPropagation()}><header className="dashboard-vacancy-modal-header"><div><span>RENT SUMMARY · {periodKey}</span><h2 id="dashboard-rent-summary-title">{labels[kind]}</h2><p>{rows.length} resident{rows.length === 1 ? '' : 's'} with {labels[kind].toLowerCase()} for this month.</p></div><button type="button" className="dashboard-modal-close" aria-label="Close rent summary" onClick={onClose}><X size={19}/></button></header><div className="dashboard-vacancy-content"><DataState error={error} loading={!data}><Table columns={['Resident', 'Rent billed', 'Rent collected', 'Outstanding', 'Actions']} empty={`No residents have ${labels[kind].toLowerCase()} for this month.`} rows={rows.map((row) => [<Link className="dashboard-rent-resident-link" to={`/residents/${row.residentObjectId}`}>{row.name}<small>{row.propertyName || ''}</small></Link>, money(Number(row.billedPaise ?? 0)), money(Number(row.collectedPaise ?? 0)), money(Number(row.outstandingPaise ?? 0)), Number(row.outstandingPaise) > 0 ? <ReminderLink key={row.residentObjectId} residentId={row.residentObjectId} periodKey={periodKey} status={row.status}/> : null])}/></DataState></div></section></div>;
}

export function DashboardLivePage() {
  const { data, error, refresh: refreshDashboard } = useData<Json>('/dashboard', true, { keepPreviousData: true });
  const properties = useData<{ properties: Json[] }>('/properties', true, { keepPreviousData: true });
  const rooms = useData<{ rooms: Json[] }>('/rooms?active=true', true, { keepPreviousData: true });
  const metrics = data?.metrics;
  const [vacancyOpen, setVacancyOpen] = useState(false);
  const [depositsOpen, setDepositsOpen] = useState(false);
  const [utilityOpen, setUtilityOpen] = useState(false);
  const [dashboardDialog, setDashboardDialog] = useState<'payment' | 'report' | null>(null);
  const [rentSummaryKind, setRentSummaryKind] = useState<DashboardRentSummaryKind | null>(null);
  const [paymentResidentId, setPaymentResidentId] = useState('');
  const [selectedPropertyId, setSelectedPropertyId] = useState('');
  const [amountsVisible, setAmountsVisible] = useState(true);
  const [propertyGenderFilter, setPropertyGenderFilter] = useState<'ALL' | 'MALE' | 'FEMALE'>('ALL');
  const dashboardMoney = (paise = 0) => amountsVisible ? money(paise) : '••••••';
  const dashboardWholeMoney = (paise = 0) => amountsVisible ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Math.round(paise / 100)) : '••••••';
  useEffect(() => {
    if (!vacancyOpen) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setVacancyOpen(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [vacancyOpen]);
  const activeProperties = (properties.data?.properties ?? []).filter((property) => property.active);
  const selectedProperty = activeProperties.find((property) => String(property._id) === selectedPropertyId) ?? activeProperties[0];
  const selectedRooms = (rooms.data?.rooms ?? []).filter((room) => String(room.propertyId ?? '') === String(selectedProperty?._id ?? '') && room.active);
  const propertyVacantBeds = selectedRooms.reduce((sum, room) => sum + Number(room.available ?? 0), 0);
  const genderBreakdown = metrics?.genderBreakdown as Json | undefined;
  const overdueRentUrl = `/billing?kind=RENT&outstanding=true&rentStatus=OVERDUE&period=${data?.period?.periodKey ?? ''}`;
  const rentBilled = Number(metrics?.rentBilledPaise ?? 0);
  const rentCollected = Number(metrics?.rentCollectedPaise ?? 0);
  const currentRentOutstanding = Math.max(0, rentBilled - rentCollected);
  const collectionPercent = rentBilled > 0 ? Math.min(100, Math.round(rentCollected / rentBilled * 100)) : 0;
  const occupancyPercent = Number(metrics?.totalBeds) > 0 ? Math.min(100, Math.round(Number(metrics?.occupiedBeds ?? 0) / Number(metrics?.totalBeds) * 100)) : 0;
  const displayedProperties = activeProperties.filter((property) => propertyGenderFilter === 'ALL' || property.gender === propertyGenderFilter).slice(0, 4);
  const allRentFollowUps = (data?.rentFollowUps ?? []) as Json[];
  const overdueFollowUps = allRentFollowUps.filter((resident) => resident.rentStatus === 'OVERDUE');
  const graceFollowUps = allRentFollowUps.filter((resident) => resident.rentStatus === 'DUE_GRACE');
  const rentFollowUps = [...overdueFollowUps.slice(0, 2), ...graceFollowUps.slice(0, 1), ...overdueFollowUps.slice(2, 3)];
  const recentPayments = (data?.recentPayments ?? []).slice(0, 3) as Json[];
  const { state: authState } = useAuth();
  const canWritePayments = authState.status === 'authenticated' && (authState.user.role === 'SUPER_ADMIN' || authState.user.permissions.includes('payments:write'));
  const canWriteUtilities = authState.status === 'authenticated' && (authState.user.role === 'SUPER_ADMIN' || authState.user.permissions.includes('utilities:write'));
  const canReadPayments = authState.status === 'authenticated' && (authState.user.role === 'SUPER_ADMIN' || authState.user.permissions.includes('payments:read'));
  const isOwner = authState.status === 'authenticated' && authState.user.role === 'SUPER_ADMIN';
  const ownerReminderData = useData<{ reminders: Json[] }>('/reminders?active=true', isOwner, { keepPreviousData: true });
  const dashboardReminders = (ownerReminderData.data?.reminders ?? []).filter((reminder) => businessDateKey(reminder.dueAt) <= businessToday()).slice(0, 5);

  return <div className="dashboard-page">
    <section className="dashboard-welcome"><div className="dashboard-welcome-copy"><div className="dashboard-welcome-eyebrow"><span className="dashboard-live-dot"/> LIVE OPERATIONS <span className="dashboard-welcome-period">{data?.period ? `${dateText(data.period.start)} “ ${dateText(data.period.end)}` : 'Current period'}</span></div><h1>Your homes,<br/><em>in good order.</em></h1><p>A clear view of the people, places and payments that keep things moving.</p></div><div className="dashboard-welcome-actions"><button type="button" className="dashboard-privacy-toggle" aria-pressed={!amountsVisible} onClick={() => setAmountsVisible(!amountsVisible)}>{amountsVisible ? <EyeOff size={15}/> : <Eye size={15}/>} {amountsVisible ? 'Hide amounts' : 'Show amounts'}</button><Link className="business-secondary dashboard-cta" to="/residents?rentStatus=OVERDUE&rentPeriod=all">Review follow-up</Link>{canWriteUtilities && <button type="button" className="business-secondary dashboard-cta" onClick={() => setUtilityOpen(true)}><Plus size={15}/> Add utility bill</button>}{canWritePayments && <button type="button" className="business-primary dashboard-cta" onClick={() => { setPaymentResidentId(''); setDashboardDialog('payment'); }}>Record payment</button>}</div></section>
    {error && <Notice tone="error">{error}</Notice>}
    {metrics ? <section className="dashboard-overview-grid" aria-label="Live monthly and occupancy summary">
      <article className="dashboard-overview-card dashboard-collections-card">
        <div className="dashboard-overview-heading"><div><small>RENT SUMMARY · {data?.period?.periodKey ?? 'CURRENT MONTH'}</small><h2>{dashboardMoney(rentCollected)} <span>collected this month</span></h2></div></div>
        <div className="dashboard-collection-facts"><button type="button" onClick={() => setRentSummaryKind('billed')} aria-haspopup="dialog"><span>Rent billed</span><b>{dashboardMoney(rentBilled)}</b></button><button type="button" onClick={() => setRentSummaryKind('collected')} aria-haspopup="dialog"><span>Rent collected</span><b>{dashboardMoney(rentCollected)}</b></button><button type="button" onClick={() => setRentSummaryKind('outstanding')} aria-haspopup="dialog"><span>Outstanding this month</span><b>{dashboardMoney(currentRentOutstanding)}</b></button><Link className="dashboard-past-due-fact" to={`/billing?kind=RENT&outstanding=true&beforePeriod=${data?.period?.periodKey ?? ''}`}><span>Past rent due</span><b>{dashboardMoney(metrics.pastDueRentPaise ?? 0)}</b></Link></div>
        <div className="dashboard-collection-progress" role="progressbar" aria-label="Monthly rent collection" aria-valuemin={0} aria-valuemax={100} aria-valuenow={collectionPercent}><i style={{width:`${collectionPercent}%`}}/></div>
        <div className="dashboard-collection-meta"><span><i/> <b>{collectionPercent}% collected</b> of billed rent</span><span>{dashboardMoney(currentRentOutstanding)} remains outstanding</span></div>
        <div className="dashboard-finance-note"><CircleDollarSign size={14}/> Overdue rent is tracked separately using saved charge due dates.</div>
        <Link className="dashboard-overview-link" to="/payments">View collections and payments <ArrowRight size={14}/></Link>
      </article>
      <article className="dashboard-overview-card dashboard-occupancy-card">
        <div className="dashboard-overview-heading"><div><small>YOUR RESIDENCES</small><h2>Occupancy</h2></div><Link className="dashboard-overview-link" to="/">Properties <ArrowRight size={14}/></Link></div>
        <div className="dashboard-occupancy-body"><div className="dashboard-occupancy-ring" role="img" aria-label={`${occupancyPercent}% of beds occupied`} style={{background:`conic-gradient(#49c5b0 ${occupancyPercent * 3.6}deg, #283743 0)`}}><div><b>{occupancyPercent}<small>%</small></b><span>occupied</span></div></div><div className="dashboard-occupancy-facts"><b>{metrics.activeResidents} <small>residents</small></b><span>across <strong>{activeProperties.length} properties</strong></span><span><i className="occupied-dot"/> {metrics.occupiedBeds} beds occupied</span><span><i className="vacant-dot"/> {metrics.availableBeds} beds available</span></div></div>
        <div className="dashboard-occupancy-divider"/><div className="dashboard-overdue-callout"><span className="dashboard-overdue-icon"><CircleDollarSign size={15}/></span><div><small>NEEDS ATTENTION</small><b>{metrics.overdueRentResidentCount ?? 0} residents overdue</b></div><Link className="dashboard-overdue-amount" to={overdueRentUrl} aria-label={`View this month's overdue rent, ${dashboardMoney(metrics.overdueRentPaise)}`}>{dashboardMoney(metrics.overdueRentPaise)}</Link></div>
        <Link className="dashboard-overview-link" to={overdueRentUrl}>View this month's overdue rent <ArrowRight size={14}/></Link>
        <button type="button" className="dashboard-overview-link dashboard-vacancy-link" onClick={() => setVacancyOpen(true)}>View rooms and vacancies <ArrowRight size={14}/></button>
      </article>
    </section> : !error && <DashboardOverviewSkeleton />}
    {metrics ? <div className="business-metrics dashboard-priority-metrics">
      <button type="button" className="dashboard-metric dashboard-metric-link dashboard-vacancy-trigger" onClick={() => setVacancyOpen(true)} aria-haspopup="dialog"><BedDouble size={18}/><span>Total beds</span><b>{metrics.totalBeds}</b><small>{metrics.occupiedBeds} occupied · {metrics.availableBeds} vacant</small></button>
      <Link className="dashboard-metric dashboard-metric-link" to="/billing?kind=RENT&outstanding=true"><CircleDollarSign size={18}/><span>Rent outstanding</span><b>{dashboardMoney(metrics.totalOutstandingRentPaise ?? metrics.outstandingRentPaise)}</b><small>Across rent charges</small></Link>
      <Link className="dashboard-metric dashboard-metric-link" to={overdueRentUrl}><CircleDollarSign size={18}/><span>Overdue residents</span><b>{metrics.overdueRentResidentCount ?? 0}</b><small>This billing period only</small></Link>
      <Link className="dashboard-metric dashboard-metric-link" to="/residents?rentStatus=DUE_GRACE"><CircleDollarSign size={18}/><span>Rent due in grace period</span><b>{metrics.dueGraceRentResidentCount ?? 0}</b><small>{dashboardMoney(metrics.dueGraceRentPaise)} due · follow-up can start</small></Link>
      <Link className="dashboard-metric dashboard-metric-link" to={overdueRentUrl}><CircleDollarSign size={18}/><span>Overdue rent</span><b>{dashboardMoney(metrics.overdueRentPaise)}</b><small>{metrics.overdueRentResidentCount ?? 0} residents · this month after grace</small></Link>
      <button type="button" className="dashboard-metric dashboard-metric-link dashboard-deposits-metric" onClick={() => canReadPayments && setDepositsOpen(true)} disabled={!canReadPayments} aria-haspopup="dialog"><WalletCards size={18}/><span>Security deposits held</span><b>{dashboardWholeMoney(metrics.securityDepositsHeldPaise ?? 0)}</b><small>Net of refunds and charge offsets · View deposit ledger</small></button>
    </div> : !error && <DashboardMetricsSkeleton />}
    {genderBreakdown ? <section className="dashboard-gender-summary"><div className="dashboard-gender-heading"><div><span className="dashboard-section-kicker">RESIDENTS & BED AVAILABILITY</span><h2>Accommodation overview</h2><p>Occupancy follows each property’s assigned gender.</p></div><Link to="/" className="business-link">View properties</Link></div><div className="dashboard-gender-cards">{(['MALE', 'FEMALE'] as const).map((gender) => { const summary = genderBreakdown[gender] as Json; const property = activeProperties.find((item) => item.gender === gender); const occupied = Number(summary?.occupiedBeds ?? 0); const total = Number(summary?.totalBeds ?? 0); const percent = total ? Math.min(100, Math.round(occupied / total * 100)) : 0; return <button type="button" className={`dashboard-gender-card ${gender === 'MALE' ? 'male' : 'female'}`} key={gender} onClick={() => { setSelectedPropertyId(String(property?._id ?? '')); setVacancyOpen(true); }}><span className="dashboard-gender-icon"><Users size={17}/></span><span className="dashboard-gender-copy"><small>ACCOMMODATION</small><b>{gender === 'MALE' ? 'Male residents' : 'Female residents'}</b></span><strong>{summary?.activeResidents ?? 0}<small> residents</small></strong><span className="dashboard-gender-detail">{occupied} / {total} beds occupied <i>·</i> {summary?.vacantBeds ?? 0} vacant <b>{percent}% occupancy</b></span><span className="dashboard-gender-track" aria-hidden="true"><i style={{width:`${percent}%`}}/></span></button>; })}</div>{Number((genderBreakdown.UNASSIGNED as Json | undefined)?.activeResidents ?? 0) > 0 || Number((genderBreakdown.UNASSIGNED as Json | undefined)?.totalBeds ?? 0) > 0 ? <Notice tone="error">Unassigned legacy records: {(genderBreakdown.UNASSIGNED as Json).activeResidents ?? 0} residents · {(genderBreakdown.UNASSIGNED as Json).vacantBeds ?? 0} vacant beds. Assign these properties/residents a gender to include them above.</Notice> : null}</section> : !error && <DashboardGenderSkeleton />}
    {isOwner && <section className="business-panel dashboard-owner-reminders"><div className="dashboard-panel-heading"><div><span className="dashboard-section-kicker">OWNER REMINDERS</span><h2>Today’s reminders</h2><p>Due reminders also alert you while the workspace is open.</p></div><Link className="business-link" to="/reminders">Manage reminders <ArrowRight size={14}/></Link></div><DataState error={ownerReminderData.error} loading={!ownerReminderData.data} loadingContent={<DashboardSkeletonList rows={2} variant="reminders" />}>{dashboardReminders.length ? <div className="dashboard-owner-reminder-list">{dashboardReminders.map((reminder) => <div className="dashboard-owner-reminder-row" key={reminder._id}><span><AlarmClock size={16}/></span><b>{reminder.title}<small>{reminder.notes || (reminder.repeatEveryHours ? `Repeats every ${reminder.repeatEveryHours} hours` : 'One-time reminder')} · {dateText(reminder.dueAt)}</small></b>{businessDateKey(reminder.dueAt) < businessToday() && <em>Overdue</em>}</div>)}</div> : <EmptyState title="Nothing due today" body="Your active reminders will appear here on their scheduled day." icon={<AlarmClock size={18}/>}/>}</DataState></section>}
    <section className="dashboard-lower-grid">
      <article className="business-panel dashboard-properties-panel"><div className="dashboard-panel-heading"><div><span className="dashboard-section-kicker">PROPERTY PERFORMANCE · {displayedProperties.length} SHOWN OF {activeProperties.length}</span><h2>Homes at a glance</h2><p>Current occupancy, rent collections and overdue balances.</p></div><Link className="business-link" to="/">All properties <ArrowRight size={14}/></Link></div><div className="dashboard-property-filters" role="group" aria-label="Filter properties by accommodation">{(['ALL','MALE','FEMALE'] as const).map((gender) => <button type="button" key={gender} aria-pressed={propertyGenderFilter===gender} onClick={() => setPropertyGenderFilter(gender)}>{gender === 'ALL' ? 'All' : gender === 'MALE' ? 'Male' : 'Female'}</button>)}</div><DataState error={properties.error} loading={!properties.data} loadingContent={<DashboardSkeletonList rows={3} />}>{displayedProperties.length ? <div className="dashboard-property-rows">{displayedProperties.map((property) => { const propertyFinancials = property.financials as Json | undefined; const total = Number(property.totalBeds ?? 0); const occupied = Number(property.occupiedBeds ?? 0); const pct = total ? Math.min(100, Math.round(occupied / total * 100)) : 0; return <Link className="dashboard-property-row" key={property._id} to={`/properties/${property._id}`}><span className="dashboard-property-icon"><Building2 size={17}/></span><span className="dashboard-property-copy"><b>{property.name}<small className={property.gender === 'FEMALE' ? 'female' : ''}>{property.gender === 'FEMALE' ? 'Female' : 'Male'}</small></b><span>{property.address || 'Property workspace'} · {property.activeResidents ?? 0} residents</span></span><span className="dashboard-property-occupancy"><b>{occupied}<small>/{total}</small></b><i><span style={{width:`${pct}%`}}/></i></span><span className="dashboard-property-financial"><small>Collected</small><b>{money(propertyFinancials?.rentCollectedPaise ?? 0)}</b></span><span className="dashboard-property-overdue"><small>Overdue</small><b>{money(propertyFinancials?.overdueRentPaise ?? 0)}</b></span><ArrowRight className="dashboard-property-arrow" size={15}/></Link>; })}</div> : <EmptyState title="No properties in this view" body="Choose another accommodation filter or add a property." icon={<Building2 size={20}/>}/>}</DataState><div className="dashboard-property-footer"><span><Building2 size={14}/> Property figures use the current saved records.</span><Link to="/">Open property workspace <ArrowRight size={13}/></Link></div></article>
      <article className="business-panel dashboard-followup-panel"><div className="dashboard-panel-heading"><div><span className="dashboard-section-kicker">A LITTLE NUDGE</span><h2>Today's follow-up</h2><p>Rent due dates have started, including residents in grace period and overdue.</p></div><span className="dashboard-followup-count">{data?.rentFollowUps?.length ?? 0} to review</span></div><DataState error={error} loading={!data} loadingContent={<DashboardSkeletonList rows={3} />}>{rentFollowUps.length ? <div className="dashboard-followup-list">{rentFollowUps.map((resident) => { const initials = String(resident.fullName ?? '?').split(/\s+/).slice(0,2).map((part: string) => part[0]).join('').toUpperCase(); return <div className="dashboard-followup-row" key={resident.residentId}><Link className="dashboard-followup-avatar" to={`/residents/${resident.residentId}`}>{initials}</Link><Link className="dashboard-followup-person" to={`/residents/${resident.residentId}`}><b>{resident.fullName}</b><small><span className={`dashboard-followup-status ${resident.rentStatus === 'OVERDUE' ? 'overdue' : 'grace'}`}>{resident.rentStatus === 'OVERDUE' ? 'OVERDUE' : 'DUE GRACE'}</span> · {resident.propertyName} · Room {resident.roomNumber || '—'} · Bed {resident.bedId || '—'} · due {dateText(resident.dueAt)} · {resident.rentStatus === 'OVERDUE' ? `${resident.daysPastDue}d late` : `${resident.daysPastDue}d into grace`}</small></Link><b className="dashboard-followup-amount">{money(resident.outstandingRentPaise)}</b><Link className="dashboard-followup-action" aria-label={`Open ${resident.fullName}`} to={`/residents/${resident.residentId}`}><ArrowRight size={15}/></Link><div className="dashboard-followup-links">{canWritePayments && <button type="button" onClick={() => { setPaymentResidentId(String(resident.residentId)); setDashboardDialog('payment'); }}>Record payment</button>}<ReminderLink residentId={resident.residentId} periodKey={data?.period?.periodKey} status={resident.rentStatus}/></div></div>; })}</div> : <EmptyState title="No rent follow-ups yet" body="Residents will appear here once their rent due date starts." icon={<Users size={20}/>}/>}</DataState><div className="dashboard-followup-footer"><Link className="dashboard-overview-link" to="/residents?rentStatus=DUE_GRACE">Open due grace residents <ArrowRight size={14}/></Link><Link className="dashboard-overview-link" to="/residents?rentStatus=OVERDUE&rentPeriod=all">Open overdue residents <ArrowRight size={14}/></Link></div></article>
    </section>
    <section className="business-panel dashboard-recent-payments"><div className="dashboard-panel-heading"><div><span className="dashboard-section-kicker">RECENT ACTIVITY</span><h2>Latest payments</h2></div><Link className="business-link" to="/payments">Payment history <ArrowRight size={14}/></Link></div><DataState error={error} loading={!data} loadingContent={<DashboardSkeletonList rows={3} variant="payments" />}>{recentPayments.length ? <div className="dashboard-recent-payment-list">{recentPayments.map((payment) => { const residentName = payment.residentId?.fullName ?? 'Resident'; const initials = String(residentName).split(/\s+/).slice(0,2).map((part: string) => part[0]).join('').toUpperCase(); const receivedOn = dateText(payment.createdAt); const paymentOn = dateText(payment.paymentDate); const backdated = payment.createdAt && receivedOn !== paymentOn; return <article className="dashboard-recent-payment" key={payment._id}><span className="dashboard-payment-avatar">{initials}</span><span className="dashboard-payment-copy"><b>{residentName}</b><small>{payment.method} · {backdated ? `received ${receivedOn} · payment date ${paymentOn}` : `received ${receivedOn}`}</small></span><strong>{money(payment.amountPaise)}</strong></article>; })}</div> : <EmptyState title="No payments recorded yet" body="Newly recorded payments will appear here." icon={<WalletCards size={20}/>}/>}</DataState></section>
    {dashboardDialog && <DashboardActionDialog kind={dashboardDialog} initialResidentId={paymentResidentId} onClose={() => setDashboardDialog(null)} onPaymentSaved={refreshDashboard} />}
    {utilityOpen && <DashboardUtilityDialog onClose={() => setUtilityOpen(false)} onSaved={() => { refreshDashboard(); setUtilityOpen(false); }} />}
    {depositsOpen && <DashboardDepositsDialog canRefund={canWritePayments} onClose={() => setDepositsOpen(false)} onSaved={refreshDashboard} />}
    {rentSummaryKind && <DashboardRentSummaryDialog kind={rentSummaryKind} periodKey={String(data?.period?.periodKey ?? businessToday().slice(0, 7))} onClose={() => setRentSummaryKind(null)} />}
    {vacancyOpen && <div className="dashboard-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setVacancyOpen(false); }}>
      <section className="dashboard-vacancy-modal" role="dialog" aria-modal="true" aria-labelledby="dashboard-vacancy-title">
        <header className="dashboard-vacancy-modal-header"><div><span>PROPERTY INVENTORY</span><h2 id="dashboard-vacancy-title">Bed availability</h2><p>Choose a property to see vacant beds by room.</p></div><button type="button" className="dashboard-modal-close" aria-label="Close vacant bed details" onClick={() => setVacancyOpen(false)}><X size={19}/></button></header>
        <div className="dashboard-vacancy-content">
          <DataState error={properties.error || rooms.error} loading={!properties.data || !rooms.data}>
            {selectedProperty ? <>
              <div className="dashboard-vacancy-selector"><label htmlFor="dashboard-vacancy-property">Property</label><select id="dashboard-vacancy-property" className="business-input" value={String(selectedProperty._id)} onChange={(event) => setSelectedPropertyId(event.target.value)}>{activeProperties.map((property) => <option key={property._id} value={String(property._id)}>{property.name}</option>)}</select><p>{propertyVacantBeds} vacant of {selectedProperty.totalBeds ?? 0} total beds</p></div>
              <section className="dashboard-vacancy-property" key={selectedProperty._id}>
                <header><div><h3>{selectedProperty.name}</h3><span>{selectedRooms.length} active {selectedRooms.length === 1 ? 'room' : 'rooms'}</span></div><b>{propertyVacantBeds} vacant</b><Link to={`/properties/${selectedProperty._id}`} onClick={() => setVacancyOpen(false)}>Open property</Link></header>
                {selectedRooms.length ? <div className="dashboard-vacancy-rooms">{selectedRooms.map((room) => {
                  const bedIds: string[] = (room.beds ?? []).filter((bed: Json) => bed.active).map((bed: Json) => String(bed.bedId));
                  const identifiers: string[] = bedIds.length ? bedIds : Array.from({ length: Number(room.capacity ?? 0) }, (_, index) => String(index + 1));
                  const occupied = new Set((room.occupiedBeds ?? []).map(String));
                  const vacantBeds = identifiers.filter((bedId) => !occupied.has(bedId));
                  return <article className="dashboard-vacancy-room" key={room._id}><div className="dashboard-vacancy-room-heading"><b>Room {room.roomNumber}</b><span>{room.roomType === 'AC' ? 'AC' : 'Non-AC'} · {room.occupied ?? 0}/{room.capacity} occupied · {room.available ?? 0} vacant</span></div><div className="dashboard-bed-chips">{identifiers.map((bedId) => <span className={occupied.has(bedId) ? 'dashboard-bed-chip bed-occupied' : 'dashboard-bed-chip bed-vacant'} key={bedId}>Bed {bedId} · {occupied.has(bedId) ? 'Occupied' : 'Vacant'}</span>)}{!identifiers.length && <small>Bed identifiers are not available for this room.</small>}</div>{vacantBeds.length > 0 && <div className="dashboard-vacancy-room-footer">Vacant beds: {vacantBeds.map((bedId) => `Bed ${bedId}`).join(', ')}</div>}</article>;
                })}</div> : <p className="dashboard-no-rooms">No active rooms are assigned to this property.</p>}
              </section>
            </> : <EmptyState title="No active properties" body="Active property inventory will appear here." icon={<Building2 size={20}/>}/>}
          </DataState>
        </div>
      </section>
    </div>}
  </div>;
}

function DashboardDepositsDialog({ canRefund, onClose, onSaved }: { canRefund: boolean; onClose: () => void; onSaved: () => void }) {
  const { data, error, refresh } = useData<{ deposits: Json[] }>('/deposits');
  const { toast } = useFeedback();
  const [refundResident, setRefundResident] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);
  async function refund(event: FormEvent<HTMLFormElement>, deposit: Json) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setMessage('');
    try {
      await api.post('/deposits', {
        residentId: deposit.residentId,
        amount: Number(form.get('amount')),
        kind: 'REFUNDED',
        paymentMethod: form.get('paymentMethod'),
        reference: form.get('reference'),
        reason: form.get('reason'),
        idempotencyKey: crypto.randomUUID(),
      });
      setRefundResident(null);
      toast(`Deposit refund recorded for ${deposit.fullName}.`);
      refresh(); onSaved();
    } catch (cause) { setMessage((cause as Error).message); }
    finally { setBusy(false); }
  }
  return <div className="dashboard-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="dashboard-vacancy-modal dashboard-deposits-modal" role="dialog" aria-modal="true" aria-labelledby="dashboard-deposits-title">
      <header className="dashboard-vacancy-modal-header"><div><span>RESIDENT FINANCES</span><h2 id="dashboard-deposits-title">Security deposits</h2><p>Held deposit balances by resident. Refunds are recorded in the deposit ledger with an audit reason.</p></div><button type="button" className="dashboard-modal-close" aria-label="Close security deposits" onClick={onClose}><X size={19}/></button></header>
      <div className="dashboard-vacancy-content">
        {message && <Notice tone="error">{message}</Notice>}
        <DataState error={error} loading={!data}>
          {data?.deposits.length ? <div className="dashboard-deposit-list">{data.deposits.map((deposit) => <article className="dashboard-deposit-row" key={deposit.residentId}>
            <div className="dashboard-deposit-person"><span>{String(deposit.fullName ?? '?').split(/\s+/).slice(0, 2).map((part: string) => part[0]).join('').toUpperCase()}</span><div><b>{deposit.fullName}</b><small>{deposit.residentCode || 'Resident'} · {deposit.status === 'ACTIVE' ? 'Active' : String(deposit.status ?? '').replaceAll('_', ' ')}</small></div></div>
            <strong>{money(deposit.balancePaise)}</strong>
            {canRefund && <button type="button" className="business-secondary dashboard-deposit-refund-trigger" onClick={() => { setRefundResident(refundResident === deposit.residentId ? null : deposit.residentId); setMessage(''); }}>{refundResident === deposit.residentId ? 'Cancel' : 'Refund'}</button>}
            {refundResident === deposit.residentId && canRefund && <form className="dashboard-deposit-refund-form" onSubmit={(event) => void refund(event, deposit)}>
              <Field label="Refund amount (₹)"><input className={inputClass} name="amount" type="number" min="0.01" max={(deposit.balancePaise / 100).toFixed(2)} step="0.01" defaultValue={(deposit.balancePaise / 100).toFixed(2)} required /></Field>
              <Field label="Method"><select className={inputClass} name="paymentMethod" defaultValue="CASH"><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option><option value="OTHER">Other</option></select></Field>
              <Field label="Reference (optional)"><input className={inputClass} name="reference" maxLength={120} /></Field>
              <Field label="Reason"><input className={inputClass} name="reason" minLength={5} maxLength={500} defaultValue={`Security deposit refund for ${deposit.fullName}`} required /></Field>
              <button type="submit" className="business-primary" disabled={busy}>{busy ? 'Recording…' : 'Record refund'}</button>
            </form>}
          </article>)}</div> : <EmptyState title="No held deposits" body="Residents with a positive deposit balance will appear here." icon={<WalletCards size={20}/>}/>}
        </DataState>
      </div>
    </section>
  </div>;
}

function DashboardUtilityDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const today = businessToday();
  const periodKey = today.slice(0, 7);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);
  async function createUtility(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const servicePeriodStart = String(values.get('servicePeriodStart'));
    const servicePeriodEnd = String(values.get('servicePeriodEnd'));
    if (servicePeriodEnd < servicePeriodStart) { setMessage('The service period end date must be on or after the start date.'); return; }
    setBusy(true); setMessage('');
    try {
      await api.post('/utilities', {
        residentId: values.get('residentId'),
        utilityType: values.get('utilityType'),
        periodKey: servicePeriodStart.slice(0, 7),
        servicePeriodStart,
        servicePeriodEnd,
        amount: Number(values.get('amount')),
        issuedAt: values.get('issuedAt'),
        dueAt: values.get('dueAt'),
        notes: values.get('notes'),
        idempotencyKey: crypto.randomUUID(),
      });
      toast('Utility bill added.'); onSaved();
    } catch (cause) { setMessage((cause as Error).message); }
    finally { setBusy(false); }
  }
  return <div className="dashboard-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="dashboard-vacancy-modal dashboard-action-modal" role="dialog" aria-modal="true" aria-labelledby="dashboard-utility-title">
      <header className="dashboard-vacancy-modal-header"><div><span>PROPERTY FINANCES</span><h2 id="dashboard-utility-title">Add utility bill</h2><p>Create a utility charge for a resident. It will appear in billing and the resident’s account.</p></div><button type="button" className="dashboard-modal-close" aria-label="Close add utility bill" disabled={busy} onClick={onClose}><X size={19}/></button></header>
      <div className="dashboard-action-content">
        {message && <Notice tone="error">{message}</Notice>}
        <form className="business-form dashboard-action-form" onSubmit={(event) => void createUtility(event)}>
            <Field label="Resident"><ResidentSearchSelect className={inputClass} name="residentId" required placeholder="Search residents" /></Field>
            <Field label="Utility type"><select className={inputClass} name="utilityType"><option value="ELECTRICITY">Electricity</option><option value="AC">AC</option><option value="OTHER">Other</option></select></Field>
            <Field label="Service period from"><input className={inputClass} name="servicePeriodStart" type="date" required defaultValue={`${periodKey}-01`} /></Field>
            <Field label="Service period to"><input className={inputClass} name="servicePeriodEnd" type="date" required defaultValue={monthEndDate(periodKey)} min={`${periodKey}-01`} /></Field>
            <Field label="Amount (₹)"><input className={inputClass} name="amount" type="number" min="0.01" step="0.01" required /></Field>
            <Field label="Issue date"><input className={inputClass} name="issuedAt" type="date" required defaultValue={today} /></Field>
            <Field label="Due date"><input className={inputClass} name="dueAt" type="date" required defaultValue={businessDatePlusDays(today, 7).toISOString().slice(0, 10)} /></Field>
            <Field label="Notes (optional)"><input className={inputClass} name="notes" maxLength={1000} /></Field>
            <div className="business-form-actions"><button type="button" className="business-secondary" disabled={busy} onClick={onClose}>Cancel</button><button className="business-primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Create utility bill'}</button></div>
          </form>
      </div>
    </section>
  </div>;
}



