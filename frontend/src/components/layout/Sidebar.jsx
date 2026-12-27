import { useContext, useEffect, useRef, useState } from 'react';
import { AppContext } from '../../App';
import Logo from '../common/Logo';
import Icon from '../common/Icon';
import { sectionOf } from './sections';

function Item({ icon, label, on, onClick }) {
  return (
    <li>
      <button className={'side-item' + (on ? ' on' : '')} aria-current={on ? 'page' : undefined}
        title={label} onClick={onClick}>
        <Icon name={icon} size={22} fill={on} />
        <span className="side-label">{label}</span>
      </button>
    </li>
  );
}

/** Whose records are on screen. Only switches: seeing and editing the person is Profile's job. */
function MemberMenu() {
  const { profiles, sel, setSel, nav } = useContext(AppContext);
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);

  // Closes the way any menu does: a click elsewhere, Escape, or tabbing away.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!rootRef.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('focusin', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('focusin', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pick = (p) => { setOpen(false); if (p.id !== sel?.id) setSel(p, sectionOf(nav.page) === 'profile'); };

  if (!sel) return null;
  const who = (
    <>
      <span className="avatar avatar-teal">{sel.name[0].toUpperCase()}</span>
      <span className="side-label switcher-text"><b>{sel.name}</b><small>{sel.relationship}</small></span>
    </>
  );
  // Nobody to switch to: a name, not a button that does nothing.
  if (profiles.length < 2) return <div className="side-member"><div className="side-who side-who-only" title={sel.name}>{who}</div></div>;

  return (
    <div className="side-member" ref={rootRef}>
      {open && (
        <div className="side-menu" id="side-menu">
          <p className="side-menu-lbl">Whose records</p>
          <ul className="side-menu-list">
            {profiles.map(p => (
              <li key={p.id}>
                <button className={'side-menu-row' + (p.id === sel?.id ? ' on' : '')} onClick={() => pick(p)}
                  aria-label={(p.id === sel?.id ? 'Viewing ' : 'Switch to ') + p.name + "'s records"}>
                  <span className={'avatar' + (p.id === sel?.id ? ' avatar-teal' : '')}>{p.name[0].toUpperCase()}</span>
                  <span className="switcher-text"><b>{p.name}</b><small>{p.relationship}</small></span>
                  {p.id === sel?.id && <Icon name="check" size={20} />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <button ref={buttonRef} className={'side-who' + (open ? ' on' : '')}
        aria-expanded={open} aria-controls={open ? 'side-menu' : undefined} title={sel.name}
        aria-label={'Switch family member, currently ' + sel.name}
        onClick={() => setOpen(o => !o)}>
        {who}
        <Icon name="unfold_more" size={20} />
      </button>
    </div>
  );
}

/**
 * The app's navigation on a laptop or desktop. Phones and tablets have TopBar and BottomNav.
 * Search is not here: Home opens with it.
 */
export default function Sidebar({ slim, onToggle }) {
  const { nav, navigate, showUpload } = useContext(AppContext);
  const page = sectionOf(nav.page);
  return (
    <header className="side">
      <div className="side-top">
        <button className="side-mark" onClick={() => navigate('home')} aria-label="MediVault home">
          <Logo size={28} color="#00236f" />
          <span className="side-label">Medi<em>Vault</em></span>
        </button>
        <button className="side-toggle" onClick={onToggle} aria-expanded={!slim}
          aria-label={slim ? 'Open the sidebar' : 'Close the sidebar'} title={slim ? 'Open the sidebar' : 'Close the sidebar'}>
          <Icon name="dock_to_right" size={22} />
        </button>
      </div>
      <button className="side-add" onClick={() => showUpload()} aria-label="Add a document to the records" title="Add document">
        <Icon name="add" size={22} /> <span className="side-label">Add document</span>
      </button>
      <nav aria-label="Main">
        <ul className="side-list">
          <Item icon="home" label="Home" on={page === 'home'} onClick={() => navigate('home')} />
          <Item icon="calendar_month" label="Visits" on={page === 'journey'} onClick={() => navigate('journey')} />
          <Item icon="assignment" label="For doctor" on={page === 'summary'} onClick={() => navigate('summary')} />
          <Item icon="person" label="Profile" on={page === 'profile'} onClick={() => navigate('profile')} />
        </ul>
      </nav>
      <MemberMenu />
    </header>
  );
}
