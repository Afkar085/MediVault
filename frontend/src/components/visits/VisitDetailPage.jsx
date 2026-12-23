import { useContext, useMemo, useState } from 'react';
import { AppContext } from '../../App';
import API from '../../api';
import Icon from '../common/Icon';
import { LedgerRow } from '../common/Ledger';
import { EmptyState, PageHeader } from '../common/ui';
import { cur, dedupeMedicines, drN, fmt, groupByVisit } from '../../utils/format';

const howTaken = (m) => [m.dosage, m.frequency, m.duration].filter(Boolean).join(' · ');

function InsuranceSwitch({ bill }) {
  const { setRecords, showToast } = useContext(AppContext);
  const [saving, setSaving] = useState(false);
  const toggle = async () => {
    setSaving(true);
    try {
      const r = await API.put('/profiles/' + bill.profile_id + '/records/' + bill.id + '/insurance');
      setRecords(prev => prev.map(x => (x.id === bill.id ? { ...x, insurance_claimed: r.data.insurance_claimed } : x)));
    } catch (e) {
      showToast('Could not update the insurance status. Please try again.', 'error');
    } finally { setSaving(false); }
  };
  return (
    <li className="visit-bill-claim">
      <span>{bill.insurance_claimed ? 'Claimed on insurance' : 'Claim on insurance?'}</span>
      <button className={'toggle' + (bill.insurance_claimed ? ' on' : '')} onClick={toggle} disabled={saving} role="switch"
        aria-checked={Boolean(bill.insurance_claimed)} aria-label={'Insurance claimed for ' + (bill.bill_title || bill.hospital_name || 'this bill')} />
    </li>
  );
}

/**
 * One visit, on one page: what it was for, what was prescribed, what it cost,
 * and every document from it in the order it happened. It used to be three
 * tabs, so seeing the bill meant leaving the prescription.
 */
export default function VisitDetailPage() {
  const { nav, goBack, records, openRecord, showUpload } = useContext(AppContext);

  // From live state, so an edit made to a document shows here at once. History
  // entries from before visits had ids carry a doctor and a date instead.
  const entry = useMemo(() => groupByVisit(records).find(e => e.kind === 'visit' && (nav.visitId
    ? e.id === nav.visitId
    : e.visit.doctorKey === nav.doctorKey && e.visit.date === nav.visitDate)), [records, nav]);

  if (!entry) {
    return (
      <div>
        <PageHeader title="Visit" onBack={goBack} />
        <EmptyState icon="event_busy" title="Nothing here any more"
          action={<button className="btn btn-primary" onClick={goBack}>Go back</button>}>
          The documents from this visit were moved or deleted.
        </EmptyState>
      </div>
    );
  }

  const { visit, records: docs } = entry;
  const diagnosis = docs.find(r => r.diagnosis && r.document_category !== 'lab_report')?.diagnosis || docs.find(r => r.diagnosis)?.diagnosis;
  const medicines = dedupeMedicines(docs.flatMap(r => r.medicines || []));
  const advice = [...new Set(docs.map(r => r.recommendations).filter(Boolean))];
  const bills = docs.filter(r => r.document_category === 'bill' && r.bill_amount != null);
  const total = bills.reduce((sum, b) => sum + Number(b.bill_amount), 0);
  const hospital = docs.find(r => r.visit?.hospital_name)?.visit.hospital_name
    || docs.find(r => r.hospital_name && r.document_category === 'prescription')?.hospital_name;

  return (
    <div>
      <PageHeader title={drN(visit.doctorName)} sub={[fmt(visit.date), hospital].filter(Boolean).join(' · ')} onBack={goBack} />

      {(diagnosis || medicines.length > 0 || advice.length > 0 || bills.length > 0) && (
        <div className="card visit-summary">
          {diagnosis && <div className="vs-block"><h2 className="eyebrow">What it was for</h2><div className="vs-diag">{diagnosis}</div></div>}
          {medicines.length > 0 && (
            <div className="vs-block">
              <h2 className="eyebrow">Medicines</h2>
              <ul className="vs-meds">
                {medicines.map((m, i) => (
                  <li key={m.id || i} className="vs-med">
                    <span className="vs-med-name">{m.name}</span>
                    {howTaken(m) && <span className="vs-med-info">{howTaken(m)}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {advice.length > 0 && <div className="vs-block"><h2 className="eyebrow">Advice</h2>{advice.map((a, i) => <p key={i} className="vs-text">{a}</p>)}</div>}
          {bills.length > 0 && <div className="visit-total"><span>Spent on this visit</span><b>{cur(total)}</b></div>}
        </div>
      )}

      <h2 className="eyebrow eyebrow-section">Documents</h2>
      <ul className="rec-group">
        {docs.map(r => [
          <LedgerRow key={r.id} r={r} onOpen={openRecord} />,
          r.document_category === 'bill' && r.bill_amount != null && <InsuranceSwitch key={r.id + '-claim'} bill={r} />,
        ])}
      </ul>

      <button className="btn btn-primary btn-block visit-add" onClick={() => showUpload('auto', visit)}>
        <Icon name="add" size={18} /> Add to this visit
      </button>
    </div>
  );
}
