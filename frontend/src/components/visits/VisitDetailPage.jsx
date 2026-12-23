import { useContext, useMemo, useState } from 'react';
import { AppContext } from '../../App';
import API from '../../api';
import Icon from '../common/Icon';
import { LedgerRow } from '../common/Ledger';
import { EmptyState, PageHeader } from '../common/ui';
import { catIcon, cur, dedupeMedicines, drN, fmt, groupByVisit, looseDrKey, visitSections } from '../../utils/format';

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

// What usually comes out of a visit. One that is not here yet is offered in
// its place, so it is plain what is missing and where it will go.
const EXPECTED = [
  ['prescription', 'Add the prescription'],
  ['lab_report', 'Add a report'],
  ['bill', 'Add a bill, from the hospital or a medical shop'],
];

/**
 * One visit, on one page, under the headings a person would use: the
 * prescription, the reports, the bills. Whatever is added here stays here,
 * whatever date or shop is printed on it.
 */
export default function VisitDetailPage() {
  const { nav, navigate, goBack, records, openRecord, showUpload } = useContext(AppContext);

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
  // The bill lists the same medicines the shop's way; the prescription's say how to take them.
  const prescribed = docs.filter(r => r.document_category !== 'bill').flatMap(r => r.medicines || []);
  const medicines = dedupeMedicines(prescribed.length ? prescribed : docs.flatMap(r => r.medicines || []));
  const advice = [...new Set(docs.map(r => r.recommendations).filter(Boolean))];
  const bills = docs.filter(r => r.document_category === 'bill' && r.bill_amount != null);
  const total = bills.reduce((sum, b) => sum + Number(b.bill_amount), 0);
  const hospital = docs.find(r => r.visit?.hospital_name)?.visit.hospital_name
    || docs.find(r => r.hospital_name && r.document_category === 'prescription')?.hospital_name;
  const sections = visitSections(docs);
  const missing = EXPECTED.filter(([key]) => !docs.some(r => r.document_category === key));

  return (
    <div>
      <PageHeader title={drN(visit.doctorName)} sub={[fmt(visit.date), hospital].filter(Boolean).join(' · ')} onBack={goBack}
        action={(
          <button className="link-btn" onClick={() => navigate('doctor-detail', { doctorKey: looseDrKey(visit.doctorName), doctorName: visit.doctorName, hospital: hospital || '' })}>All visits</button>
        )} />

      {(diagnosis || medicines.length > 0 || advice.length > 0) && (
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
        </div>
      )}

      {sections.map(s => (
        <section key={s.key} className="visit-section" aria-labelledby={'vs-' + s.key}>
          <div className="visit-section-head">
            <h2 id={'vs-' + s.key}>{s.title}</h2>
            {s.key === 'bill' && bills.length > 0 && <span className="visit-total">Spent <b>{cur(total)}</b></span>}
            <button className="link-btn" onClick={() => showUpload('auto', visit)} aria-label={'Add another to ' + s.title.toLowerCase()}><Icon name="add" size={18} />Add</button>
          </div>
          <ul className="rec-group">
            {s.records.map(r => [
              <LedgerRow key={r.id} r={r} onOpen={openRecord} inVisit />,
              r.document_category === 'bill' && r.bill_amount != null && <InsuranceSwitch key={r.id + '-claim'} bill={r} />,
            ])}
          </ul>
        </section>
      ))}

      {missing.length > 0 && (
        <div className="visit-missing">
          {missing.map(([key, text]) => (
            <button key={key} className="dashed-btn" onClick={() => showUpload(key === 'bill' ? 'bill' : 'auto', visit)}>
              <Icon name={catIcon(key)} size={20} /> {text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
