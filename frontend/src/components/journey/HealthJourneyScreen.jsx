import { useState, useEffect, useContext, useMemo } from 'react';
import { AppContext } from '../../App';
import API from '../../api';
import { InlineMarkdown } from '../ask/AnswerText';
import Icon from '../common/Icon';
import Ledger, { LedgerRow, monthLabel } from '../common/Ledger';
import VisitCard from '../common/VisitCard';
import { catIcon, cur, groupByVisit, todayISO } from '../../utils/format';
import { PageHeader, EmptyState } from '../common/ui';

/** A short AI summary, written only when someone asks for it. */
function Summary({ sel }) {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!sel || !open || lines !== null) return undefined;
    let cancelled = false;
    setLoading(true);
    setError(false);
    // Writing the summary can take a while; that is not a sleeping server.
    API.get('/profiles/' + sel.id + '/health-journey', { timeout: 90000 })
      .then(r => {
        if (cancelled) return;
        setLines((r.data.summary || '').split('\n').filter(l => l.trim()).map(l => l.replace(/^[-*•]\s*/, '').trim()));
        setLoading(false);
      })
      .catch(() => { if (!cancelled) { setError(true); setLoading(false); } });
    return () => { cancelled = true; };
  }, [sel, open, lines, attempt]);

  return (
    <div className={'ai-summary' + (open ? ' open' : '')}>
      <button className="summary-head" onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <Icon name="auto_awesome" size={20} />
        <span className="summary-title">Your health so far, in short</span>
        <Icon name={open ? 'expand_less' : 'expand_more'} size={22} />
      </button>
      {open && (
        <div className="summary-body">
          {loading && <p className="muted-line"><span className="spinner spinner-xs" aria-hidden="true" /> Writing…</p>}
          {error && (
            <p className="muted-line" role="alert">Couldn’t write it right now. <button className="linkish" onClick={() => setAttempt(a => a + 1)}>Retry</button></p>
          )}
          {!loading && !error && lines && (
            <>
              <ul className="summary-list">{lines.map((l, i) => <li key={i}><InlineMarkdown text={l} /></li>)}</ul>
              <p className="summary-note">Written by AI from your records. Not medical advice.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

const PAGE = 20;

/** A document that is in no visit, as a card of its own beside the visits. */
export const LooseDocument = (props) => <li className="loose-doc"><ul><LedgerRow {...props} /></ul></li>;

/** Visits, and anything that belongs to none, newest first under each month. */
function Months({ records, openRecord, navigate, showUpload }) {
  const [shown, setShown] = useState(PAGE);
  const entries = useMemo(() => groupByVisit(records), [records]);
  const months = [];
  entries.slice(0, shown).forEach(e => {
    const key = e.date.slice(0, 7) || 'undated';
    if (months[months.length - 1]?.key !== key) months.push({ key, entries: [] });
    months[months.length - 1].entries.push(e);
  });
  return (
    <div className="timeline">
      {months.map(m => (
        <section key={m.key} className={'tl-month' + (m.key === todayISO().slice(0, 7) ? ' tl-now' : '')} aria-label={monthLabel(m.key)}>
          <h2 className="tl-label">{monthLabel(m.key)}{m.key === todayISO().slice(0, 7) && <span className="month-now">This month</span>}</h2>
          <ul className="visit-list">
            {m.entries.map(e => (e.kind === 'visit'
              ? <VisitCard key={e.id} entry={e} onOpen={openRecord} onAdd={(v) => showUpload('auto', v)} onOpenVisit={(en) => navigate('visit-detail', { visitId: en.id })} />
              : <LooseDocument key={e.id} r={e.record} onOpen={openRecord} />))}
          </ul>
        </section>
      ))}
      {entries.length > shown && <button className="more-btn" onClick={() => setShown(n => n + PAGE)}>Show more ({entries.length - shown})</button>}
    </div>
  );
}

const KINDS = [
  [null, 'Visits'], ['prescription', 'Prescriptions'], ['lab_report', 'Reports'], ['bill', 'Bills'],
];
const NONE = { prescription: 'No prescriptions yet', lab_report: 'No reports yet', bill: 'No bills yet' };

/** Everything for this person by date: as visits, or one kind of document. */
export default function HealthJourneyScreen() {
  const { sel, nav, updateNavParams, records, openRecord, navigate, showUpload } = useContext(AppContext);
  const kind = nav.kind || null;
  const done = records.filter(r => r.status === 'done');
  const visits = useMemo(() => groupByVisit(records).filter(e => e.kind === 'visit').length, [records]);
  const ofKind = kind ? records.filter(r => r.document_category === kind && r.status !== 'failed') : [];
  const spent = kind === 'bill' ? ofKind.reduce((n, r) => n + Number(r.bill_amount || 0), 0) : 0;

  return (
    <div>
      <PageHeader title="Visits" sub={records.length ? visits + (visits === 1 ? ' visit' : ' visits') + ' · ' + records.length + (records.length === 1 ? ' document' : ' documents') : ''} />
      {!records.length ? (
        <EmptyState icon="calendar_month" title="No visits yet"
          action={<button className="btn btn-primary" onClick={() => showUpload()}><Icon name="add" size={18} /> Add a document</button>}>
          Add a prescription and its visit appears here, with the reports and bills that go with it.
        </EmptyState>
      ) : (
        <>
          <div className="chips" role="tablist" aria-label="What to show">
            {KINDS.map(([k, label]) => (
              <button key={label} role="tab" aria-selected={kind === k} className={'chip' + (kind === k ? ' active' : '')} onClick={() => updateNavParams({ kind: k })}>{label}</button>
            ))}
          </div>
          {!kind && done.length > 0 && <Summary key={sel?.id} sel={sel} />}
          {!kind && <Months key={sel?.id} records={records} openRecord={openRecord} navigate={navigate} showUpload={showUpload} />}
          {spent > 0 && <p className="page-line">{cur(spent)} on {ofKind.length} {ofKind.length === 1 ? 'bill' : 'bills'}</p>}
          {kind && ofKind.length > 0 && <Ledger key={kind + sel?.id} records={ofKind} onOpen={openRecord} />}
          {kind && !ofKind.length && <EmptyState icon={catIcon(kind)} title={NONE[kind]}>Add one with the + button and it appears here.</EmptyState>}
        </>
      )}
    </div>
  );
}
