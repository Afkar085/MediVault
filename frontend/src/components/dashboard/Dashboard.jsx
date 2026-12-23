import { useState, useContext } from 'react';
import { AppContext } from '../../App';
import {
  fmt, fmtRel, drN, isPending, isFailed, failedOnService, isUnchecked, reviewReasons,
  uniqueMedicines, getRecordFiles, possibleDuplicates, summaryOf, thumbUrl, groupByVisit } from '../../utils/format';
import Icon from '../common/Icon';
import { LedgerRow, typeName } from '../common/Ledger';
import VisitCard from '../common/VisitCard';
import { EmptyState } from '../common/ui';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

/**
 * Only what needs the person, one line each, with the action that resolves it.
 * Every line is computed from the records, so fixing the record removes it.
 */
function Attention({ records, openRecord, openReview, retryRecord, navigate, dismissedDupes }) {
  const [retrying, setRetrying] = useState(null);
  const pending = records.filter(isPending);
  const failed = records.filter(isFailed);
  const toCheck = records.filter(isUnchecked);
  const review = records.filter(r => !isUnchecked(r) && reviewReasons(r).length > 0);
  const dupes = possibleDuplicates(records, dismissedDupes);
  if (!pending.length && !failed.length && !toCheck.length && !review.length && !dupes.length) return null;

  const retry = async (r) => { setRetrying(r.id); await retryRecord(r); setRetrying(null); };
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

  return (
    <section className="attention" aria-label="Needs attention">
      {pending.length > 0 && (
        <div className="att-row" role="status">
          <span className="att-icon"><span className="spinner spinner-sm" aria-hidden="true" /></span>
          <span className="att-text">Reading {plural(pending.length, 'document', 'documents')}…</span>
        </div>
      )}
      {failed.length > 0 && (
        <div className="att-block">
          <div className="att-row">
            <span className="att-icon tone-error"><Icon name="error" size={20} /></span>
            <span className="att-text">
              <b>{plural(failed.length, 'document', 'documents')} couldn’t be read</b>
              {failed.every(failedOnService) && (
                <small>The service that reads documents couldn’t be reached. Your files are safe.</small>
              )}
            </span>
          </div>
          {failed.map(r => {
            const thumb = getRecordFiles(r)[0];
            return (
              <div key={r.id} className="att-doc">
                <button className="att-doc-open" onClick={() => openRecord(r)}
                  aria-label={'Open the ' + typeName(r).toLowerCase() + ' uploaded ' + fmtRel(r.created_at)}>
                  <span className="att-thumb">{thumb ? <img src={thumbUrl(thumb)} alt="" loading="lazy" decoding="async" /> : <Icon name="description" size={18} />}</span>
                  <span><b>{typeName(r)}</b><small>Added {fmtRel(r.created_at)}</small></span>
                </button>
                <button className="btn btn-secondary btn-sm" onClick={() => retry(r)} disabled={retrying === r.id}>
                  {retrying === r.id ? 'Starting…' : 'Try again'}
                </button>
              </div>
            );
          })}
        </div>
      )}
      {toCheck.length > 0 && (
        <div className="att-row">
          <span className="att-icon tone-warning"><Icon name="fact_check" size={20} /></span>
          <span className="att-text"><b>{plural(toCheck.length, 'new document', 'new documents')} to check</b></span>
          <button className="btn btn-secondary btn-sm" onClick={() => (toCheck.length === 1 ? openReview(toCheck[0]) : navigate('review'))}>Check</button>
        </div>
      )}
      {review.length > 0 && (
        <div className="att-row">
          <span className="att-icon tone-warning"><Icon name="edit_note" size={20} /></span>
          <span className="att-text"><b>{plural(review.length, 'record is', 'records are')} missing details</b></span>
          <button className="btn btn-secondary btn-sm" onClick={() => navigate('review')}>Fix</button>
        </div>
      )}
      {dupes.length > 0 && (
        <div className="att-row">
          <span className="att-icon tone-warning"><Icon name="content_copy" size={20} /></span>
          <span className="att-text"><b>{dupes.length === 1 ? '2 records may be duplicates' : dupes.length + ' possible duplicates'}</b></span>
          <button className="btn btn-secondary btn-sm" onClick={() => navigate('review')}>Compare</button>
        </div>
      )}
    </section>
  );
}

/** What is being taken today, from the prescriptions' own dates and days. */
function TakingNow({ records, sel, navigate, openRecord }) {
  const now = summaryOf(records).now;
  const everyDay = (sel.long_term_medicines || []).filter(m => m.name);
  if (!now.length && !everyDay.length) return null;
  const lines = [
    ...now.map(m => ({ key: m.key, name: m.name, how: m.how, side: 'Day ' + m.day + ' of ' + m.days, part: m.day / m.days, open: () => openRecord(m.record) })),
    ...everyDay.map(m => ({ key: 'd:' + m.name, name: m.name, how: [m.dosage, m.frequency].filter(Boolean).join(' · '), side: 'Every day', open: () => navigate('summary') })),
  ];
  return (
    <section className="block">
      <div className="block-head">
        <h2>Taking now</h2>
        {lines.length > 3 && <button className="link-btn" onClick={() => navigate('summary')}>See all {lines.length}</button>}
      </div>
      <ul className="rec-group">
        {lines.slice(0, 3).map(m => (
          <li key={m.key}>
            <button className="now-row" onClick={m.open}>
              <span className="now-main"><b>{m.name}</b>{m.how && <small>{m.how}</small>}</span>
              <span className="now-side">{m.side}</span>
              {m.part && <span className="now-bar" aria-hidden="true"><i style={{ width: Math.round(m.part * 100) + '%' }} /></span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Every kind of thing kept here, by name, with how many there are. */
function Browse({ records, docGroups, navigate }) {
  const saved = records.filter(r => !isFailed(r));
  const byCat = c => saved.filter(r => r.document_category === c).length;
  const tiles = [
    { icon: 'description', label: 'Prescriptions', unit: 'prescription', n: byCat('prescription'), go: () => navigate('journey', { kind: 'prescription' }) },
    { icon: 'science', label: 'Reports', unit: 'report', n: byCat('lab_report'), go: () => navigate('labs') },
    { icon: 'receipt_long', label: 'Bills', unit: 'bill', n: byCat('bill'), go: () => navigate('journey', { kind: 'bill' }) },
    { icon: 'medication', label: 'Medicines', unit: 'medicine', n: uniqueMedicines(records).length, go: () => navigate('search', { filter: 'Medicines' }) },
    { icon: 'stethoscope', label: 'Doctors', unit: 'doctor', n: Object.keys(docGroups).filter(k => k !== 'unassigned').length, go: () => navigate('doctors') },
  ];
  return (
    <section className="block">
      <div className="block-head"><h2>Everything saved</h2></div>
      <div className="list-card">
        {tiles.map(t => (
          <button key={t.label} className="list-row" onClick={t.go} aria-label={t.n + ' ' + t.unit + (t.n === 1 ? '' : 's')}>
            <span className="cat-icon tone-navy"><Icon name={t.icon} size={20} /></span>
            <span className="list-row-body list-row-title">{t.label}</span>
            <span className="browse-n">{t.n}</span>
            <Icon name="chevron_right" size={20} style={{ color: 'var(--ink-4)' }} />
          </button>
        ))}
      </div>
    </section>
  );
}

export default function Dashboard() {
  const {
    sel, records, loading, loadError, docGroups, dismissedDupes,
    navigate, openRecord, openReview, refreshRecords, retryRecord, showUpload, justFiled, dismissFiled,
  } = useContext(AppContext);
  const filed = justFiled ? records.find(r => r.id === justFiled && r.status === 'done') : null;

  if (loading) {
    return (
      <div className="page-loading" aria-busy="true" aria-label="Loading records">
        <div className="skeleton" style={{ width: '55%', height: 28 }} />
        <div className="skeleton-grid">{Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton" style={{ height: 92 }} />)}</div>
        {Array.from({ length: 3 }, (_, i) => <div key={i} className="skeleton" style={{ height: 56, marginTop: 12 }} />)}
      </div>
    );
  }

  if (!sel) {
    return (
      <EmptyState icon="group" title="Add a family member"
        action={<button className="btn btn-primary" onClick={() => navigate('profile', { add: true })}>Add member</button>}>
        Each person gets their own records.
      </EmptyState>
    );
  }

  if (loadError) {
    return (
      <EmptyState icon="cloud_off" title="Couldn't load these records"
        action={<button className="btn btn-primary" onClick={refreshRecords}>Try again</button>}>
        Check your connection. Nothing was lost.
      </EmptyState>
    );
  }

  const saved = records.filter(r => !isFailed(r));
  const lastVisit = fmt(saved.map(r => r.visit?.visit_date || r.document_date).filter(Boolean).sort().pop());

  return (
    <div className="home">
      <header className="hello">
        <h1>{greeting()}, {sel.name.split(' ')[0]}</h1>
        {saved.length > 0 && (
          <p>{saved.length} {saved.length === 1 ? 'document' : 'documents'}{lastVisit ? ' · last visit ' + lastVisit : ''}</p>
        )}
      </header>

      {filed && (
        <section className="card filed-card" aria-label="Just added">
          <div className="filed-head"><Icon name="task_alt" size={20} /> Read and filed</div>
          <dl className="filed-rows">
            <div><dt>Type</dt><dd>{typeName(filed)}</dd></div>
            {filed.doctor_name && <div><dt>Doctor</dt><dd>{drN(filed.doctor_name)}</dd></div>}
            {filed.document_date && <div><dt>Date</dt><dd>{fmt(filed.document_date)}</dd></div>}
            {filed.medicines?.length > 0 && <div><dt>Medicines</dt><dd>{filed.medicines.length} found</dd></div>}
          </dl>
          <div className="filed-btns">
            <button className="btn btn-secondary" onClick={dismissFiled}>OK</button>
            <button className="btn btn-primary" onClick={() => { (isUnchecked(filed) ? openReview : openRecord)(filed); dismissFiled(); }}>Open and check</button>
          </div>
        </section>
      )}

      {records.length > 0 && (
        <button className="home-search" onClick={() => navigate('search')}>
          <Icon name="search" size={20} /> Search a doctor, medicine or test
        </button>
      )}

      <Attention records={records} openRecord={openRecord} openReview={openReview} retryRecord={retryRecord} navigate={navigate} dismissedDupes={dismissedDupes} />

      {records.length === 0 ? (
        <EmptyState icon="add_a_photo" title="No records yet"
          action={<button className="btn btn-primary" onClick={() => showUpload()}><Icon name="add" size={18} /> Add a document</button>}>
          Photograph a prescription, report or bill. MediVault reads it and puts it in the right visit.
        </EmptyState>
      ) : (
        <>
          <div className="quick">
            <button className="quick-btn" onClick={() => navigate('summary')}><Icon name="assignment" size={24} /><span>Show a doctor</span></button>
            <button className="quick-btn" onClick={() => navigate('search', { mode: 'ask' })}><Icon name="chat_bubble" size={24} /><span>Ask a question</span></button>
            <button className="quick-btn" onClick={() => showUpload('bill')}><Icon name="receipt_long" size={24} /><span>Add a bill</span></button>
          </div>

          <TakingNow records={records} sel={sel} navigate={navigate} openRecord={openRecord} />

          <section className="block">
            <div className="block-head">
              <h2>Latest visits</h2>
              <button className="link-btn" onClick={() => navigate('journey')}>See all</button>
            </div>
            {/* Failed documents are already listed above, with their actions. */}
            <ul className="visit-list">
              {groupByVisit(saved).slice(0, 3).map(e => (e.kind === 'visit'
                ? <VisitCard key={e.id} entry={e} onOpen={openRecord} onAdd={(v) => showUpload('auto', v)}
                    onOpenVisit={(en) => navigate('visit-detail', { visitId: en.id })} />
                : <li key={e.id} className="loose-doc"><ul><LedgerRow r={e.record} onOpen={openRecord} /></ul></li>))}
            </ul>
          </section>

          <Browse records={records} docGroups={docGroups} navigate={navigate} />
        </>
      )}
    </div>
  );
}
