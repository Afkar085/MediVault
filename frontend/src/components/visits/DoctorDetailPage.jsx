import { useContext, useState } from 'react';
import { AppContext } from '../../App';
import API from '../../api';
import { drN, fmt, groupByVisit, looseDrKey, normalizeDrKey } from '../../utils/format';
import Icon from '../common/Icon';
import Modal from '../common/Modal';
import { LedgerRow } from '../common/Ledger';
import VisitCard from '../common/VisitCard';
import { PageHeader, EmptyState } from '../common/ui';

/** How alike two names are, 0 to 1, by the letter pairs they share. */
const alike = (a, b) => {
  const pairs = (s) => { const t = looseDrKey(s); return Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2)); };
  const x = pairs(a), y = pairs(b);
  return x.length && y.length ? (2 * x.filter(p => y.includes(p)).length) / (x.length + y.length) : 0;
};

/**
 * Correct a doctor's name once, everywhere. Choosing another doctor from the
 * list is how one person read two ways becomes one doctor again.
 */
function NameSheet({ name, spellings, others, onClose, onDone }) {
  const { sel, showToast, refreshRecords } = useContext(AppContext);
  const [value, setValue] = useState(drN(name));
  const [saving, setSaving] = useState(false);
  const similar = others.map(o => [alike(name, o), o]).filter(([n]) => n > 0.45).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, o]) => o);

  const save = async (to) => {
    if (saving || !normalizeDrKey(to)) return;
    setSaving(true);
    try {
      await API.put('/profiles/' + sel.id + '/doctors', { names: spellings, to: to.trim() });
      await refreshRecords();
      showToast('Changed to ' + drN(to) + ' on every document');
      onDone(to.trim());
    } catch (e) {
      showToast(typeof e?.response?.data?.detail === 'string' ? e.response.data.detail : 'Couldn’t change it. Try again.', 'error');
      setSaving(false);
    }
  };

  return (
    <Modal onClose={() => !saving && onClose()} className="overlay" boxClassName="add-modal" label="Doctor’s name">
      <h2 className="dialog-title">Doctor’s name</h2>
      <label className="field"><span className="field-lbl">Name on every document</span>
        <input className="field-inp" value={value} maxLength={200} onChange={e => setValue(e.target.value)} onKeyDown={e => e.key === 'Enter' && save(value)} /></label>
      {similar.length > 0 && (
        <div className="field">
          <span className="field-lbl">Or is this the same person?</span>
          <div className="choice-row">{similar.map(o => <button key={o} type="button" className="choice-opt sm" disabled={saving} onClick={() => save(o)}>{drN(o)}</button>)}</div>
        </div>
      )}
      <div className="confirm-btns">
        <button className="btn btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
        <button className="btn btn-primary" onClick={() => save(value)} disabled={saving || !normalizeDrKey(value)}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </Modal>
  );
}

export default function DoctorDetailPage() {
  const { nav, updateNavParams, navigate, goBack, docGroups, docNameMap, openRecord, showUpload } = useContext(AppContext);
  const { doctorKey, doctorName, specialty, hospital } = nav;
  const [naming, setNaming] = useState(false);

  const docs = docGroups[doctorKey] || [];
  const entries = groupByVisit(docs);
  const visits = entries.filter(e => e.kind === 'visit');
  const loose = entries.filter(e => e.kind === 'record').map(e => e.record);
  const unassigned = !doctorName || doctorName === 'Unassigned';
  const spellings = [...new Set(docs.flatMap(r => [r.doctor_name, r.visit?.doctor_name]).filter(n => looseDrKey(n) === doctorKey))];
  const others = Object.keys(docNameMap || {}).filter(k => k !== doctorKey && k !== 'unassigned').map(k => docNameMap[k]);

  return (
    <div>
      <PageHeader title={unassigned ? 'No doctor on these' : drN(doctorName)} sub={[specialty, hospital].filter(Boolean).join(' · ')} onBack={goBack}
        action={!unassigned && spellings.length > 0 && <button className="icon-btn" onClick={() => setNaming(true)} aria-label="Correct the doctor’s name"><Icon name="edit" size={20} /></button>} />

      {!unassigned && docs.length > 0 && (
        <p className="page-line">{visits.length} {visits.length === 1 ? 'visit' : 'visits'} · {docs.length} {docs.length === 1 ? 'document' : 'documents'}{visits[0] ? ' · last ' + fmt(visits[0].date) : ''}</p>
      )}

      {!unassigned && (
        <button className="btn btn-primary btn-block doctor-add" onClick={() => showUpload('auto', null, doctorName)}>
          <Icon name="add_a_photo" size={20} /> Add to {drN(doctorName)}
        </button>
      )}

      {docs.length === 0 && (
        <EmptyState icon="calendar_month" title="No visits yet">Add a prescription and the visit appears here.</EmptyState>
      )}

      {visits.length > 0 && (
        <ul className="visit-list">
          {visits.map(e => (
            <VisitCard key={e.id} entry={e} onDoctorPage onOpen={openRecord} onAdd={(v) => showUpload('auto', v)} onOpenVisit={(en) => navigate('visit-detail', { visitId: en.id })} />
          ))}
        </ul>
      )}

      {loose.length > 0 && visits.length > 0 && <h2 className="eyebrow eyebrow-section">Not in a visit</h2>}
      {loose.length > 0 && <ul className="rec-group">{loose.map(r => <LedgerRow key={r.id} r={r} onOpen={openRecord} />)}</ul>}

      {naming && (
        <NameSheet name={doctorName} spellings={spellings} others={others} onClose={() => setNaming(false)}
          onDone={(to) => { setNaming(false); updateNavParams({ doctorKey: looseDrKey(to), doctorName: to }); }} />
      )}
    </div>
  );
}
