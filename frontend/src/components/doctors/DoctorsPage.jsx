import { useContext, useState } from 'react';
import { AppContext } from '../../App';
import { groupByVisit, drN, drInitial, fmt, fmtRel, getRecordDate, doctorHospital } from '../../utils/format';
import Icon from '../common/Icon';
import { PageHeader, EmptyState } from '../common/ui';
import { clickable } from '../../utils/interaction';

export default function DoctorsPage() {
  const { docGroups, docNameMap, sortedDocs, navigate, goBack } = useContext(AppContext);

  const openDoctor = (key) => {
    const visits = docGroups[key] || [];
    navigate('doctor-detail', {
      doctorKey: key,
      doctorName: docNameMap[key],
      specialty: visits.find(v => v.specialty)?.specialty || '',
      hospital: doctorHospital(visits),
    });
  };

  const named = sortedDocs.filter(k => k !== 'unassigned');
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const matches = (key) => {
    if (!needle) return true;
    const visits = docGroups[key] || [];
    return [docNameMap[key], visits.find(v => v.specialty)?.specialty, doctorHospital(visits)]
      .filter(Boolean).join(' ').toLowerCase().includes(needle);
  };
  const shownDocs = sortedDocs.filter(matches);

  return (
    <div>
      <PageHeader title="Doctors" sub={named.length ? named.length + (named.length === 1 ? ' doctor' : ' doctors') : ''} onBack={goBack} />

      {sortedDocs.length === 0 && (
        <EmptyState icon="stethoscope" title="No doctors yet">
          Upload a prescription and the doctor on it appears here.
        </EmptyState>
      )}

      {named.length > 4 && (
        <label className="field doctor-search">
          <span className="sr-only">Find a doctor</span>
          <input className="field-inp" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Find a doctor, hospital or specialty" />
        </label>
      )}
      {sortedDocs.length > 0 && shownDocs.length === 0 && <p className="muted-line">No doctor matches “{q}”.</p>}

      {shownDocs.length > 0 && (
        <div className="list-card">
          {shownDocs.map(key => {
            const visits = docGroups[key] || [];
            const last = visits[0];
            const specialty = visits.find(v => v.specialty)?.specialty || '';
            const hospital = doctorHospital(visits);
            const displayName = docNameMap[key] || key;
            const unassigned = key === 'unassigned';
            const theirs = groupByVisit(visits).filter(e => e.kind === 'visit');
            const seen = theirs.length;
            const lastDate = theirs[0] ? fmt(theirs[0].date) : last ? (fmt(getRecordDate(last)) || fmtRel(last.created_at)) : '';

            return (
              <div key={key} className="list-row" {...clickable(() => openDoctor(key), unassigned ? 'Records with no doctor' : 'Visits with ' + drN(displayName))}>
                <div className={'avatar' + (unassigned ? ' avatar-muted' : '')}>{unassigned ? <Icon name="help" size={18} /> : drInitial(displayName)}</div>
                <div className="list-row-body">
                  <div className="list-row-title">{unassigned ? 'No doctor on these' : drN(displayName)}</div>
                  <div className="list-row-sub">{[specialty, hospital].filter(Boolean).join(' · ') || (lastDate && 'Last ' + lastDate)}</div>
                  <div className="list-row-extra">{[seen && seen + (seen === 1 ? ' visit' : ' visits'), visits.length + (visits.length === 1 ? ' document' : ' documents')].filter(Boolean).join(' · ')}</div>
                </div>
                <div className="list-row-meta">{lastDate}</div>
                <Icon name="chevron_right" size={20} style={{ color: 'var(--ink-4)' }} />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
