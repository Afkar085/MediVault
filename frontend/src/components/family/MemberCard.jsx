import Icon from '../common/Icon';

function Row({ label, children }) {
  return (
    <div className="dl-row">
      <dt>{label}</dt>
      <dd>{children || <span className="muted">Not added</span>}</dd>
    </div>
  );
}

/** Everything saved about the person, in the open, with one button to change it. */
export default function MemberCard({ member, onEdit }) {
  const allergies = member.allergies || [];
  const conditions = member.conditions || [];
  const medicines = (member.long_term_medicines || []).filter(m => m.name);
  return (
    <section className="card member-card" aria-label={member.name + "'s profile"}>
      <div className="member-card-head">
        <div className="avatar avatar-lg avatar-teal">{member.name[0].toUpperCase()}</div>
        <div className="member-card-who">
          <h2 className="profile-name">{member.name}</h2>
          <div className="profile-sub">{member.relationship}</div>
        </div>
        <button className="btn btn-primary" onClick={onEdit}><Icon name="edit" size={18} /> Edit profile</button>
      </div>
      <dl>
        <Row label="Blood group">{member.blood_group}</Row>
        <Row label="Allergies">
          {allergies.length > 0 && <span className="member-pills">{allergies.map(a => <span key={a} className="pill pill-error">{a}</span>)}</span>}
        </Row>
        <Row label="Conditions">
          {conditions.length > 0 && <span className="member-pills">{conditions.map(c => <span key={c} className="pill pill-warning">{c}</span>)}</span>}
        </Row>
        <Row label="Daily medicines">
          {medicines.length > 0 && (
            <ul className="member-meds">
              {medicines.map((m, i) => (
                <li key={i}><b>{m.name}</b> <span className="muted">{[m.dosage, m.frequency, m.for_what && 'for ' + m.for_what].filter(Boolean).join(' · ')}</span></li>
              ))}
            </ul>
          )}
        </Row>
      </dl>
    </section>
  );
}
