import { useContext, useMemo, useState } from 'react';
import { AppContext } from '../../App';
import API from '../../api';
import Icon from '../common/Icon';
import { drN, fmt, nearbyVisits, sameVisit, visitOf } from '../../utils/format';

/**
 * Which visit a document came from, and one tap to change it.
 *
 * A pharmacy bill names no doctor, so nothing on the page can say. Saved as
 * soon as it is tapped: it is a filing choice, not an edit to the document,
 * and the document's own date never changes.
 */
export default function VisitPicker({ record, children }) {
  const { records, setRecords, showToast } = useContext(AppContext);
  const [current, setCurrent] = useState(() => visitOf(record));
  const [choosing, setChoosing] = useState(false);
  const [saving, setSaving] = useState(null);
  const own = records.find(r => r.id === record.id) || record;
  const choices = useMemo(() => {
    const near = nearbyVisits(records.filter(r => r.profile_id === record.profile_id), record, 4);
    return near.filter(v => !sameVisit(v, current)).slice(0, 3);
  }, [records, record, current]);

  // The demo, or a server that does not keep visits: show the visit, but
  // there is nothing to move it to.
  if (!('visit_id' in own) && !('visit_id' in record)) {
    return current ? (
      <section className="visit-strip" aria-label="This visit">
        <div className="visit-strip-lbl">Visit to {drN(current.doctorName)}, {fmt(current.date)}</div>
        {children}
      </section>
    ) : null;
  }
  if (!current && !choices.length) return null;

  const move = async (visit) => {
    if (saving) return;
    setSaving(visit?.id || 'none');
    try {
      const r = await API.put('/profiles/' + record.profile_id + '/records/' + record.id + '/visit', { visit_id: visit?.visitId || null });
      setCurrent(visitOf(r.data));
      setRecords(prev => prev.map(x => (x.id === r.data.id ? { ...x, ...r.data } : x)));
      setChoosing(false);
      showToast(visit ? 'Moved to the visit with ' + drN(visit.doctorName) : 'Taken out of the visit');
    } catch (e) {
      showToast(e?.response?.data?.detail || 'Couldn’t move it. Try again.', 'error');
    } finally { setSaving(null); }
  };

  const open = choosing || !current;
  return (
    <section className="visit-strip" aria-label={current ? 'This visit' : 'Which visit'}>
      <div className="visit-strip-lbl visit-strip-top">
        <span>{current ? 'Visit to ' + drN(current.doctorName) + ', ' + fmt(current.date) : 'Which visit is this from?'}</span>
        {current && (choices.length > 0 || choosing) && (
          <button type="button" className="link-btn" onClick={() => setChoosing(c => !c)}>{choosing ? 'Cancel' : 'Change'}</button>
        )}
      </div>
      {open && (
        <div className="visit-strip-row">
          {choices.map(v => (
            <button key={v.id} type="button" className="visit-chip" disabled={!!saving} onClick={() => move(v)}>
              {saving === v.id ? <span className="spinner spinner-xs" aria-hidden="true" /> : <Icon name="stethoscope" size={18} />}
              {drN(v.doctorName)} · {fmt(v.date)}
            </button>
          ))}
          {current && <button type="button" className="visit-chip visit-chip-add" disabled={!!saving} onClick={() => move(null)}>None of these</button>}
        </div>
      )}
      {!choosing && current && children}
    </section>
  );
}
