import { useState, useContext } from 'react';
import { AppContext } from '../../App';
import {
  fmt, fmtRel, drN, drInitial, doctorHospital, isPending, isFailed, failedOnService, isUnchecked, reviewReasons,
  uniqueMedicines, getRecordFiles, possibleDuplicates, thumbUrl, groupByVisit } from '../../utils/format';
import Icon from '../common/Icon';
import { LedgerRow, typeName } from '../common/Ledger';
import VisitCard from '../common/VisitCard';
import { EmptyState } from '../common/ui';
import { clickable } from '../../utils/interaction';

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

/** Everything kept here, by kind, at a glance: one tap to any of it. */
function Tiles({ records, docGroups, navigate }) {
  const saved = records.filter(r => !isFailed(r));
  const byCat = c => saved.filter(r => r.document_category === c).length;
  const tiles = [
    { icon: 'description', tone: 'rx', label: 'Prescriptions', unit: 'prescription', n: byCat('prescription'), go: () => navigate('journey', { kind: 'prescription' }) },
    { icon: 'science', tone: 'lab', label: 'Reports', unit: 'report', n: byCat('lab_report'), go: () => navigate('labs') },
    { icon: 'receipt_long', tone: 'bill', label: 'Bills', unit: 'bill', n: byCat('bill'), go: () => navigate('journey', { kind: 'bill' }) },
    { icon: 'medication', tone: 'med', label: 'Medicines', unit: 'medicine', n: uniqueMedicines(records).length, go: () => navigate('search', { filter: 'Medicines' }) },
    { icon: 'stethoscope', tone: 'dr', label: 'Doctors', unit: 'doctor', n: Object.keys(docGroups).filter(k => k !== 'unassigned').length, go: () => navigate('doctors') },
  ];
  return (
    <div className="tiles">
      {tiles.map(t => (
        <button key={t.label} className="tile" onClick={t.go} aria-label={t.n + ' ' + t.unit + (t.n === 1 ? '' : 's')}>
          <span className={'tile-icon tone-' + t.tone}><Icon name={t.icon} size={22} /></span>
          <span className="tile-n">{t.n}</span>
          <span className="tile-l">{t.label}</span>
        </button>
      ))}
      <button className="tile tile-timeline" onClick={() => navigate('journey')} aria-label="Timeline of every visit">
        <span className="tile-icon"><Icon name="timeline" size={22} /></span>
        <span className="tile-n"><Icon name="arrow_forward" size={22} /></span>
        <span className="tile-l">Timeline</span>
      </button>
    </div>
  );
}

function Doctors({ docGroups, docNameMap, sortedDocs, navigate }) {
  const top = sortedDocs.filter(k => k !== 'unassigned').slice(0, 3);
  if (!top.length) return null;
  return (
    <section className="block">
      <div className="block-head">
        <h2>Doctors</h2>
        <button className="link-btn" onClick={() => navigate('doctors')}>See all</button>
      </div>
      <ul className="plain-list">
        {top.map(key => {
          const visits = docGroups[key] || [];
          const name = docNameMap[key] || key;
          const specialty = visits.find(v => v.specialty)?.specialty || '';
          const hospital = doctorHospital(visits);
          const lastVisit = visits.map(v => v.document_date).filter(Boolean).sort().pop();
          const open = () => navigate('doctor-detail', { doctorKey: key, doctorName: name, specialty, hospital });
          return (
            <li key={key}>
              <div className="person-row" {...clickable(open, 'Visits with ' + drN(name))}>
                <span className="avatar">{drInitial(name)}</span>
                <span className="person-body">
                  <b>{drN(name)}</b>
                  <small>{[specialty, hospital].filter(Boolean).join(' · ') || (fmt(lastVisit) ? 'Last visit ' + fmt(lastVisit) : 'No visit date')}</small>
                </span>
                <span className="person-count" aria-label={visits.length + ' documents'}>{visits.length}</span>
                <Icon name="chevron_right" size={20} />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function Dashboard() {
  const {
    sel, records, loading, loadError, docGroups, docNameMap, sortedDocs, dismissedDupes,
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
        <div className="home-search">
          <button className="home-search-find" onClick={() => navigate('search')}><Icon name="search" size={20} /> <span>Search your records</span></button>
          <button className="home-search-ask" onClick={() => navigate('search', { mode: 'ask' })} aria-label="Ask a question about your records"><Icon name="auto_awesome" size={18} /> Ask</button>
        </div>
      )}

      <Attention records={records} openRecord={openRecord} openReview={openReview} retryRecord={retryRecord} navigate={navigate} dismissedDupes={dismissedDupes} />

      {records.length === 0 ? (
        <EmptyState icon="add_a_photo" title="No records yet"
          action={<button className="btn btn-primary" onClick={() => showUpload()}><Icon name="add" size={18} /> Add a document</button>}>
          Photograph a prescription, report or bill. MediVault reads it and puts it in the right visit.
        </EmptyState>
      ) : (
        <>
          <Tiles records={records} docGroups={docGroups} navigate={navigate} />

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

          <Doctors docGroups={docGroups} docNameMap={docNameMap} sortedDocs={sortedDocs} navigate={navigate} />
        </>
      )}
    </div>
  );
}
