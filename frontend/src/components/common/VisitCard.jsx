import Icon from './Icon';
import { LedgerRow, recordTitle, rowLabel, typeName } from './Ledger';
import { catIcon, cur, drN, fmt, parseDate, visitSections } from '../../utils/format';

const SHOWN = 4;

/** What a document is, beside its type: the medicines, the amount, the test. */
const detail = (r) => {
  if (r.document_category === 'bill') return recordTitle(r) === 'Bill' ? '' : recordTitle(r);
  const meds = r.medicines || [];
  if (meds.length) return meds.slice(0, 2).map(m => m.name).join(', ') + (meds.length > 2 ? ' and ' + (meds.length - 2) + ' more' : '');
  return r.document_category === 'lab_report' ? r.diagnosis || r.hospital_name || '' : '';
};

function DateChip({ date }) {
  const d = parseDate(date);
  if (!d) return null;
  return (
    <span className="date-chip" aria-hidden="true">
      <span className="date-chip-mon">{d.toLocaleDateString('en-IN', { month: 'short' })}</span>
      <span className="date-chip-day">{d.getDate()}</span>
    </span>
  );
}

/**
 * One visit, like a folder: whose, when, what for, and one plain line for each
 * document inside it. "Add" puts the next one in the same folder.
 */
export default function VisitCard({ entry, onOpen, onOpenVisit, onAdd, onDoctorPage = false }) {
  const { visit, records } = entry;
  const diagnosis = records.find(r => r.diagnosis && r.document_category !== 'lab_report')?.diagnosis || records.find(r => r.diagnosis)?.diagnosis;
  const ordered = visitSections(records).flatMap(s => s.records);
  return (
    <li className="visit-card">
      <button className="visit-card-head" onClick={() => onOpenVisit(entry)} aria-label={'Visit to ' + drN(visit.doctorName) + ', ' + fmt(visit.date)}>
        <DateChip date={visit.date} />
        <span className="visit-card-who">
          <span className="visit-card-title">{onDoctorPage ? diagnosis || 'Visit' : drN(visit.doctorName)}</span>
          <span className="visit-card-sub">{[fmt(visit.date), !onDoctorPage && diagnosis].filter(Boolean).join(' · ')}</span>
        </span>
        <Icon name="chevron_right" size={20} />
      </button>
      <ul className="visit-docs">
        {ordered.slice(0, SHOWN).map(r => (
          <li key={r.id}>
            <button className="visit-doc" onClick={() => onOpen(r)} aria-label={rowLabel(r)}>
              <span className={'visit-doc-icon cat-' + (r.document_category || 'other')}><Icon name={catIcon(r.document_category)} size={18} /></span>
              <span className="visit-doc-type">{typeName(r)}</span>
              <span className="visit-doc-detail">{detail(r)}</span>
              {r.document_category === 'bill' && r.bill_amount != null && <span className="visit-doc-amount">{cur(r.bill_amount)}</span>}
            </button>
          </li>
        ))}
      </ul>
      <div className="visit-card-foot">
        {ordered.length > SHOWN && <button className="link-btn" onClick={() => onOpenVisit(entry)}>{ordered.length - SHOWN} more</button>}
        <button className="link-btn visit-card-add" onClick={() => onAdd(visit)} aria-label={'Add to the visit with ' + drN(visit.doctorName)}>
          <Icon name="add" size={18} />Add bill or report
        </button>
      </div>
    </li>
  );
}

/** A document that is in no visit, as a card of its own beside the visits. */
export const LooseDocument = (props) => <li className="loose-doc"><ul><LedgerRow {...props} /></ul></li>;
