import { useContext } from 'react';
import { AppContext } from '../../App';
import { fmt, drN, drInitial, getRecordDate, groupByVisit, parseDate } from '../../utils/format';
import Icon from '../common/Icon';
import { LedgerRow } from '../common/Ledger';
import { PageHeader, EmptyState } from '../common/ui';
import { clickable } from '../../utils/interaction';

const CAT_LABEL = { prescription: 'Rx', lab_report: 'Lab', bill: 'Bill', discharge_summary: 'Discharge' };

export default function DoctorDetailPage() {
  const { nav, navigate, goBack, docGroups, openRecord } = useContext(AppContext);
  const { doctorKey, doctorName, specialty, hospital } = nav;

  const visits = docGroups[doctorKey] || [];
  const entries = groupByVisit(visits);
  const byVisit = entries.filter(e => e.kind === 'visit');
  const loose = entries.filter(e => e.kind === 'record').map(e => e.record);
  const lastDate = byVisit[0]?.date || getRecordDate(visits[0] || {});
  const unassigned = !doctorName || doctorName === 'Unassigned';

  return (
    <div>
      <PageHeader title={unassigned ? 'No doctor recorded' : drN(doctorName)} sub={[specialty, hospital].filter(Boolean).join(' · ')} onBack={goBack} />

      <div className="card dr-hero">
        <div className="avatar avatar-lg">{drInitial(doctorName)}</div>
        <div className="dr-hero-stats">
          <div>
            <div className="stat-val">{byVisit.length}</div>
            <div className="stat-lbl">{byVisit.length === 1 ? 'Visit' : 'Visits'}</div>
          </div>
          <div>
            <div className="stat-val">{visits.length}</div>
            <div className="stat-lbl">{visits.length === 1 ? 'Document' : 'Documents'}</div>
          </div>
          {lastDate && (
            <div>
              <div className="stat-val stat-val-sm">{fmt(lastDate)}</div>
              <div className="stat-lbl">Last visit</div>
            </div>
          )}
        </div>
      </div>

      {visits.length === 0 && (
        <EmptyState icon="calendar_month" title="No visits yet">Add a prescription and the visit appears here.</EmptyState>
      )}

      {byVisit.length > 0 && <h2 className="eyebrow eyebrow-section">Visits</h2>}
      {byVisit.length > 0 && (
        <div className="list-card">
          {byVisit.map(e => {
            const cats = [...new Set(e.records.map(r => r.document_category).filter(Boolean))];
            const label = e.records.find(r => r.diagnosis)?.diagnosis || '';
            return (
              <div key={e.id} className="list-row" {...clickable(() => navigate('visit-detail', { visitId: e.id }), 'Visit on ' + fmt(e.date))}>
                <div className="date-chip">
                  <span className="date-chip-mon">{parseDate(e.date)?.toLocaleDateString('en-IN', { month: 'short' })}</span>
                  <span className="date-chip-day">{Number(e.date.slice(8, 10))}</span>
                </div>
                <div className="list-row-body">
                  <div className="list-row-title">{fmt(e.date)}</div>
                  {label && <div className="list-row-sub">{label}</div>}
                  {cats.length > 0 && <div className="badges">{cats.map(c => <span key={c} className={'badge cat-' + c}>{CAT_LABEL[c] || 'Document'}</span>)}</div>}
                </div>
                <Icon name="chevron_right" size={20} style={{ color: 'var(--ink-4)' }} />
              </div>
            );
          })}
        </div>
      )}

      {loose.length > 0 && <h2 className="eyebrow eyebrow-section">{byVisit.length ? 'Not from a visit' : 'Documents'}</h2>}
      {loose.length > 0 && <ul className="rec-group">{loose.map(r => <LedgerRow key={r.id} r={r} onOpen={openRecord} />)}</ul>}
    </div>
  );
}
