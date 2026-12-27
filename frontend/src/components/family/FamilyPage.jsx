import { useState, useContext, useEffect } from 'react';
import { AppContext } from '../../App';
import API from '../../api';
import Modal from '../common/Modal';
import Icon from '../common/Icon';
import MemberCard from './MemberCard';
import HealthFields, { emptyHealth, healthOf, healthPayload } from './HealthFields';

const RELATIONSHIPS = ['Self', 'Father', 'Mother', 'Spouse', 'Son', 'Daughter', 'Brother', 'Sister', 'Other'];

/**
 * The family list, with add and edit. It lives inside Profile and nowhere else:
 * it used to be reachable from the top toggle, a bottom tab and Profile, three
 * doors to one room. Switching whose records are shown is the toggle's job.
 *
 * On a desktop the person being viewed gets a full card, so the list is only
 * the others, and what Profile passes in fills the two columns.
 */
export default function FamilyPage({ desktop = false, underCard = null, underList = null }) {
  const { profiles, sel, addProfile, updateProfile, removeProfile, showToast, navigate, nav, updateNavParams } = useContext(AppContext);
  const [modal, setModal] = useState(null); // null | 'add' | profile object being edited
  const [form, setForm] = useState({ name: '', relationship: '' });
  const [health, setHealth] = useState(emptyHealth);
  const [ld, setLd] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);

  const openAdd = () => { setForm({ name: '', relationship: '' }); setHealth(emptyHealth()); setModal('add'); };
  const openEdit = (p) => { setForm({ name: p.name, relationship: p.relationship }); setHealth(healthOf(p)); setModal(p); };
  const closeModal = () => { setModal(null); setConfirmDel(null); };

  // The "+" folder tab lands here asking to add someone straight away.
  useEffect(() => {
    if (nav.add) {
      setForm({ name: '', relationship: '' });
      setHealth(emptyHealth());
      setModal('add');
      updateNavParams({ add: false });
    }
  }, [nav.add, updateNavParams]);

  const errorText = (e) => {
    const detail = e?.response?.data?.detail;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail) && detail[0]?.msg) return detail[0].msg.replace(/^Value error, /, '');
    return 'Please check your connection and try again.';
  };

  // Health details go only when there is something to save, or the member
  // already has them, so adding someone still works before migration 011.
  const healthBody = () => {
    const body = healthPayload(health, modal !== 'add');
    const anything = body.allergies.length || body.conditions.length || body.long_term_medicines.length || body.blood_group;
    const hadColumns = modal !== 'add' && modal && 'allergies' in modal;
    return anything || hadColumns ? body : {};
  };

  const handleSave = async () => {
    if (!form.name.trim() || !form.relationship) return;
    setLd(true);
    try {
      if (modal === 'add') {
        const r = await API.post('/profiles', { ...form, name: form.name.trim(), ...healthBody() });
        addProfile(r.data);
        showToast('Family member added');
      } else {
        const r = await API.put('/profiles/' + modal.id, { ...form, name: form.name.trim(), ...healthBody() });
        updateProfile(modal.id, r.data);
        showToast('Family member updated');
      }
      closeModal();
    } catch (e) {
      showToast('Couldn’t save: ' + errorText(e), 'error');
    } finally { setLd(false); }
  };

  const handleDelete = async () => {
    setLd(true);
    try {
      await API.delete('/profiles/' + modal.id);
      removeProfile(modal.id);
      showToast('Family member deleted');
      closeModal();
      navigate('home');
    } catch (e) {
      showToast('Couldn’t delete: ' + errorText(e), 'error');
    } finally { setLd(false); }
  };

  const editing = modal && modal !== 'add';

  const listed = desktop ? profiles.filter(p => p.id !== sel?.id) : profiles;

  const list = (
    <>
      <h2 className="eyebrow eyebrow-section">{desktop && sel && listed.length > 0 ? 'Rest of the family' : 'Family'}</h2>

      {listed.length > 0 && <div className="list-card">
        {listed.map(p => (
          <div key={p.id} className={'list-row' + (sel?.id === p.id ? ' selected' : '')}>
            <div className={'avatar' + (sel?.id === p.id ? ' avatar-teal' : '')}>{p.name[0].toUpperCase()}</div>
            <div className="list-row-body">
              <div className="list-row-title">{p.name}</div>
              <div className="list-row-sub">{p.relationship}</div>
            </div>
            {sel?.id === p.id && <span className="pill pill-success">Viewing</span>}
            <button className="icon-btn" onClick={e => { e.stopPropagation(); openEdit(p); }} aria-label={'Edit ' + p.name}>
              <Icon name="edit" size={18} />
            </button>
          </div>
        ))}
      </div>}

      <button className="dashed-btn" onClick={openAdd}><Icon name="person_add" size={18} /> Add a family member</button>
    </>
  );

  return (
    <div>
      {desktop ? (
        <div className="profile-cols">
          <div>{sel && <MemberCard member={sel} onEdit={() => openEdit(sel)} />}{underCard}</div>
          <div>{list}{underList}</div>
        </div>
      ) : list}

      {modal && !confirmDel && (
        <Modal onClose={closeModal} boxClassName="add-modal" label={editing ? 'Edit family member' : 'Add family member'}>
          <div className="dialog-title">{editing ? 'Edit family member' : 'Add a family member'}</div>
          <label className="field">
            <span className="field-lbl">Name</span>
            <input className="field-inp" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Full name" maxLength={100} autoFocus />
          </label>
          <label className="field">
            <span className="field-lbl">Relationship</span>
            <select className="field-inp" value={form.relationship} onChange={e => setForm({ ...form, relationship: e.target.value })}>
              <option value="">Select…</option>
              {RELATIONSHIPS.map(r => <option key={r}>{r}</option>)}
            </select>
          </label>
          <HealthFields value={health} onChange={setHealth} showBloodGroup={Boolean(editing)} />
          <div className="dialog-btns">
            {editing && (
              <button className="btn btn-danger-quiet" onClick={() => setConfirmDel(true)} disabled={ld}>Delete</button>
            )}
            <span className="m-ftr-spacer" />
            <button className="btn btn-secondary" onClick={closeModal}>Cancel</button>
            <button className="btn btn-primary" onClick={handleSave} disabled={ld || !form.name.trim() || !form.relationship}>{ld ? 'Saving…' : 'Save'}</button>
          </div>
        </Modal>
      )}

      {modal && confirmDel && (
        <Modal onClose={() => !ld && setConfirmDel(false)} boxClassName="confirm-box" label={'Delete ' + modal.name + '?'}>
          <div className="confirm-icon"><Icon name="person_remove" size={22} /></div>
          <div className="confirm-title">Delete {modal.name}?</div>
          <div className="confirm-text">This permanently deletes this family member and all of their medical records, documents, and bills.</div>
          <div className="confirm-btns">
            <button className="btn btn-secondary" onClick={() => setConfirmDel(false)} disabled={ld}>Cancel</button>
            <button className="btn btn-danger" onClick={handleDelete} disabled={ld}>{ld ? 'Deleting…' : 'Delete'}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
